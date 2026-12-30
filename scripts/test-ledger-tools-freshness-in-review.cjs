// The REVIEW review group: the IR vectors from bob-cli `docs/freshness.md`
// §10, run through the real memo on a small in-memory vault, then what the
// vectors cannot say: how the group follows agents as they return, what
// happens when a lookup fails, and what the footer paints. Startup, config
// edits, and list reloads run through the whole live plugin in
// `test-ledger-tools-review-lane.cjs`.
process.env.TZ = "America/New_York";
process.env.XDG_CONFIG_HOME = "/definitely/missing/freshness-in-review-test";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { BOB_CLI_SKIP, bobCliFixturePath } = require("./bob-cli-checkout.cjs");
const { LedgerToolsPlugin, mail } = require("./gmail-tasks-harness.cjs");
const { bump, byKey, regroupHarness, rowKey } = require("./freshness-regroup-harness.cjs");
const h = LedgerToolsPlugin.helpers;

const FIXTURE_PATH = path.join(
  __dirname, "../plugins/bob-ledger-tools/scripts/fixtures/freshness_in_review/vectors.json",
);
const { defaults, cases } = JSON.parse(fs.readFileSync(FIXTURE_PATH, "utf8"));
const NOW = Date.parse(defaults.now);
const TODAY = defaults.today;
const { words, walking, vectorReview } = regroupHarness(defaults);

// --- Vectors ------------------------------------------------------------------

test("the REVIEW vectors are a byte-for-byte copy of bob-cli's", { skip: BOB_CLI_SKIP }, () => {
  assert.deepEqual(fs.readFileSync(FIXTURE_PATH), fs.readFileSync(bobCliFixturePath("freshness_in_review", "vectors.json")));
});

for (const vector of cases) {
  test(`${vector.id} ${vector.summary}`, async (t) => {
    const { memo } = await vectorReview(t, vector);
    assert.deepEqual(memo.queue.map(rowKey), vector.order);
    const actual = Object.fromEntries(memo.queue.map((entry) => {
      const got = { tier: entry.tier, decide: entry.decide };
      if (entry.baseTier !== entry.tier) got.base_tier = entry.baseTier;
      if (entry.tier !== "in_review") {
        assert.deepEqual([entry.agent, entry.linkCh], [null, null], rowKey(entry));
        return [rowKey(entry), got];
      }
      assert.equal(entry.tierLabel, "REVIEW");
      // The column opens the agent that the row names: just inside its link, or
      // 0 when it is the line's first.
      const line = entry.originalMarkdown;
      const at = entry.linkCh === 0 ? line.indexOf(vector.config?.includes("bots") ? "[[bots/" : "[[agents/") : entry.linkCh - 2;
      assert.ok(line.startsWith(`[[${entry.agent.note.replace(/\.md$/, "")}`, at), `${rowKey(entry)} opens at ${at}`);
      return [rowKey(entry), { ...got, agent: { ...entry.agent }, words: words(entry) }];
    }));
    assert.deepEqual(actual, vector.expect);
    if (!vector.counts) return;
    const { counts } = memo;
    assert.deepEqual({
      in_review_due: counts.inReviewDue, pending_due: counts.pendingDue,
      walk: counts.walk, due: counts.due, decide: counts.decide,
    }, vector.counts);
    assert.equal(counts.byTier.in_review, counts.inReviewDue);
  });
}

// REVIEW never adds a row. With every lookup failing it is off, GMAIL stands,
// and a waiting agent no longer holds the decay question of a PENDING row.
test("with no agent lookup every row is in its base group, and only held decisions come back", async (t) => {
  let moved = 0;
  let held = 0;
  for (const vector of cases) {
    t.mock.timers.reset();
    const { plugin, memo: on } = await vectorReview(t, vector);
    const waits = new Set(on.queue
      .filter((entry) => entry.baseTier === "pending" && plugin.reviewLaneRow(entry).agent)
      .map(rowKey));
    plugin.reviewLaneRow = () => { throw new Error("no metadata"); };
    bump(plugin, "freshnessAgentGen");
    const off = plugin.freshnessEnsureMemo();
    assert.notEqual(on, off);
    const base = byKey(off);
    assert.equal(base.size, on.queue.length, vector.id);
    const placed = { tier: 0, tierLabel: 0, agent: 0, linkCh: 0, rank: 0, tierRank: 0, tierTotal: 0 };
    for (const entry of on.queue) {
      const row = base.get(rowKey(entry));
      assert.equal(row.tier, entry.tier === "in_review" ? "pending" : entry.tier, vector.id);
      const decide = row.decide && !waits.has(rowKey(entry));
      assert.deepEqual({ ...row, ...placed, decide }, { ...entry, ...placed }, vector.id);
      if (row.decide !== entry.decide) held += 1;
      moved += entry.tier === row.tier ? 0 : 1;
    }
    const groups = { byTier: 0, inReviewDue: 0, pendingDue: 0, decide: 0 };
    assert.deepEqual({ ...off.counts, ...groups }, { ...on.counts, ...groups }, vector.id);
    assert.equal(off.counts.byTier.in_review, 0);
    assert.equal(off.counts.pendingDue, on.counts.pendingDue + on.counts.inReviewDue, vector.id);
    const decisions = ({ queue }) => queue.filter((entry) => entry.decide).length;
    assert.deepEqual([off.counts.decide, on.counts.decide], [decisions(off), decisions(on)], vector.id);
  }
  assert.equal(held, 2, "IR9 and IR17 each hold one decision");
  assert.ok(moved > 20, `the vectors must move rows: ${moved}`);
});

// --- Agents as they change ---------------------------------------------------------

const agent = (name, state, since = "2026-12-24T10:00:00-05:00", extra = {}) =>
  ({ agent: name, run: `run-${name}`, state, state_since: since, evidence: 1, ...extra });
const row = (title, name, fresh = "2026-12-20") =>
  `- [/] #task ${title} [[agents/2026/${name}|🤖 ${name}]] [fresh:: ${fresh}]`;
const WALK = {
  "a.md": row("Alpha", "ann"),
  "b.md": row("Beta", "bob"),
  "c.md": "- [*] #task Gamma [[agents/2026/ann|🤖 ann]] [fresh:: 2026-12-20]",
  "plain.md": "- [ ] #task Paint",
  "agents/2026/ann.md": agent("ann", "running"),
  "agents/2026/bob.md": agent("bob", "review"),
};

test("one failed lookup leaves only its own row in PENDING, and GMAIL where it was", async (t) => {
  const review = await walking(t, {
    ...WALK,
    "agents/2026/ann.md": agent("ann", "failed"),
    "m.md": "- [/] #task Mail [[mail/ada]] [[agents/2026/bob|🤖 bob]] [fresh:: 2026-12-20]",
    "mail/ada.md": mail("Ada", "yours", "2026-12-23T09:00:00-05:00"),
  });
  const { plugin } = review;
  assert.deepEqual(review.tiers(), ["gmail m.md:1", "new plain.md:1", "in_review a.md:1", "in_review b.md:1", "next c.md:1"]);
  const lookup = plugin.reviewLaneRow;
  plugin.reviewLaneRow = function failing(task) {
    if (task.path === "a.md") throw new Error("no metadata");
    return lookup.call(this, task);
  };
  bump(plugin, "freshnessAgentGen");
  plugin.freshnessEnsureMemo();
  assert.deepEqual(review.tiers(), ["gmail m.md:1", "new plain.md:1", "in_review b.md:1", "pending a.md:1", "next c.md:1"]);
});

test("a return mid-walk moves the row to REVIEW, and evaluates no note again", async (t) => {
  const review = await walking(t, WALK);
  assert.deepEqual(review.tiers(), ["new plain.md:1", "in_review b.md:1", "pending a.md:1", "next c.md:1"]);
  const { agentGen, reloads, evaluatedNotes } = review;
  review.vault.edit("agents/2026/ann.md", agent("ann", "failed"));
  await review.settle();
  assert.deepEqual(review.tiers(), ["new plain.md:1", "in_review a.md:1", "in_review b.md:1", "next c.md:1"]);
  assert.equal(review.agentGen, agentGen + 1);
  assert.equal(review.reloads, reloads + 1, "open queries read the new order once");
  assert.equal(review.evaluatedNotes, evaluatedNotes, "the per-note cache still stands");
  assert.equal([...review.plugin.freshnessNoteCache.values()].flatMap((note) => note.fullEvaluated)
    .some((evaluated) => evaluated.tier === "in_review"), false, "and never holds the overlay");
  // Sent back, it is PENDING again.
  review.vault.edit("agents/2026/ann.md", agent("ann", "review", undefined, { change_request: "5a0c" }));
  await review.settle();
  assert.deepEqual(review.tiers(), ["new plain.md:1", "in_review b.md:1", "pending a.md:1", "next c.md:1"]);
});

test("a new state, name or time at the same note reaches the queue, though the same agents wait", async (t) => {
  const review = await walking(t, { ...WALK, "agents/2026/ann.md": agent("ann", "failed") });
  const { plugin, vault } = review;
  const laneKey = plugin.reviewLaneKey();
  const seen = async (note) => {
    const { agentGen } = review;
    vault.edit("agents/2026/ann.md", note);
    await review.settle();
    assert.equal(plugin.reviewLaneKey(), laneKey);
    assert.equal(review.agentGen, agentGen + 1);
    return words(byKey(review.memo).get("a.md:1"));
  };
  assert.equal(await seen(agent("ann", "needs_you", "2026-12-24T11:18:00-05:00")), "ann · needs you · 42m");
  assert.equal(await seen(agent("ann-2", "needs_you", "2026-12-24T11:18:00-05:00")), "ann-2 · needs you · 42m");
  assert.equal(await seen(agent("ann-2", "needs_you", "2026-12-24T11:30:00-05:00")), "ann-2 · needs you · 30m");
});

test("failed to needs you on the same note reorders REVIEW for the notes not yet walked", async (t) => {
  const review = await walking(t, {
    "a.md": `${row("One", "ann")}\n${row("Two", "bob")}`,
    "agents/2026/ann.md": agent("ann", "failed"),
    "agents/2026/bob.md": agent("bob", "failed", "2026-12-24T09:00:00-05:00"),
  });
  assert.deepEqual(review.tiers(), ["in_review a.md:1", "in_review a.md:2"]);
  const { reloads } = review;
  review.vault.edit("agents/2026/bob.md", agent("bob", "needs_you"));
  await review.settle();
  assert.deepEqual(review.tiers(), ["in_review a.md:2", "in_review a.md:1"]);
  assert.equal(review.reloads, reloads + 1);
});

test("a note keeps its place in REVIEW for the day while its rows are answered", async (t) => {
  const review = await walking(t, {
    "a.md": `${row("Late", "old")}\n${row("Asks", "ask")}`,
    "b.md": row("Broken", "bad"),
    "agents/2026/old.md": agent("old", "review"),
    "agents/2026/ask.md": agent("ask", "needs_you"),
    "agents/2026/bad.md": agent("bad", "failed"),
  });
  assert.deepEqual(review.tiers(), ["in_review a.md:2", "in_review a.md:1", "in_review b.md:1"]);
  review.vault.edit("a.md", `${row("Late", "old")}\n${row("Asks", "ask", TODAY)}`);
  bump(review.plugin, "freshnessTasksGen");
  review.plugin.freshnessRequestBackgroundMemo();
  await review.settle();
  assert.deepEqual(review.tiers(), ["in_review a.md:1", "in_review b.md:1"]);
});

test("changes the review does not show rebuild nothing, and a burst rebuilds once", async (t) => {
  const review = await walking(t, WALK);
  const { agentGen, memo, reloads, vault } = review;
  // A heartbeat, a new summary, an agent only a Next task links, and prose.
  vault.edit("agents/2026/ann.md", agent("ann", "running", "2026-12-24T11:59:00-05:00"));
  vault.edit("agents/2026/bob.md", agent("bob", "review", undefined, { summary: "More detail" }));
  vault.edit("agents/2026/zoe.md", agent("zoe", "needs_you"));
  vault.edit("prose.md", "Typing");
  await review.settle();
  assert.equal(review.agentGen, agentGen);
  assert.equal(review.memo, memo);
  const { freshnessMemoPublishCount } = review.plugin;
  for (const state of ["failed", "review", "needs_you"]) {
    vault.edit("agents/2026/ann.md", agent("ann", state));
    vault.edit("agents/2026/bob.md", agent("bob", state));
  }
  await review.settle();
  assert.equal(review.agentGen, agentGen + 1);
  assert.equal(review.plugin.freshnessMemoPublishCount, freshnessMemoPublishCount + 1);
  assert.equal(review.reloads, reloads + 1);
  assert.deepEqual(review.tiers(), ["new plain.md:1", "in_review a.md:1", "in_review b.md:1", "next c.md:1"]);
});

test("a return during a rebuild joins it and keeps its evaluations", async (t) => {
  const review = await walking(t, WALK);
  const { plugin, vault, evaluatedNotes } = review;
  plugin.freshnessSliceNoteBound = 1;
  vault.edit("plain.md", "- [ ] #task Paint the door");
  bump(plugin, "freshnessTasksGen");
  plugin.freshnessRequestBackgroundMemo();
  assert.ok(plugin.freshnessSliceJob);
  vault.edit("agents/2026/ann.md", agent("ann", "failed"));
  await review.settle();
  assert.deepEqual(review.tiers(), ["new plain.md:1", "in_review a.md:1", "in_review b.md:1", "next c.md:1"]);
  assert.equal(plugin.freshnessSliceJob, null);
  assert.equal(review.evaluatedNotes, evaluatedNotes + 1, "only the edited note");
});

// --- The decay question ---------------------------------------------------------------

const DECAY = { freshness: { decay: { pending_keeps: 2 } } };
const kept = (count, extra = "") =>
  `- [/] #task Lease ${extra}[[agents/2026/ann|🤖 ann]] [fresh:: 2026-12-20] [keeps:: ${count}]`;
const ADA = { "mail/ada.md": mail("Ada", "yours", "2026-12-23T09:00:00-05:00") };

// One task with its agent, and a Navigation new enough to ask about WIP.
async function deciding(t, line, state, { config = DECAY, notes = {}, card = 3 } = {}) {
  const review = await walking(t, { "a.md": line, "agents/2026/ann.md": agent("ann", state), ...notes }, { config });
  review.vault.app.plugins.plugins["bob-navigation-hotkeys"] = { api: { freshnessDecayCard: { version: card } } };
  // Task Freshness marks exactly as the editor and a rendered view ask for them.
  review.marks = () => {
    const { plugin } = review;
    const source = h.freshnessMarkSource(line, TODAY);
    const { lineNumber } = plugin.freshnessMemo.rows.find((candidate) => candidate.path === "a.md");
    plugin.freshnessMarkSnapshot = null;
    const editor = plugin.freshnessMarkModelForLine({ source, text: line, path: "a.md", lineNumber, doc: line });
    // The line moved: the editor falls back to rows with the same fields.
    const moved = plugin.freshnessMarkModelForLine({ source, text: line, path: "a.md", lineNumber: 40, doc: line });
    const rendered = plugin.freshnessMarkModelForText({ source, path: "a.md" });
    const view = ({ glyph, decide, dots, tooltip }) =>
      ({ glyph, decide, dots, asks: (/Bob asks [^\n]*/.exec(tooltip) || [null])[0] });
    assert.deepEqual(view(rendered), view(editor), "a rendered view agrees with the editor");
    assert.deepEqual(view(moved), view(editor), "and so does a moved line");
    return view(editor);
  };
  review.answer = async (next) => {
    review.vault.edit("agents/2026/ann.md", agent("ann", next));
    await review.settle();
  };
  return review;
}

test("a waiting agent holds a due decision, and answering it asks again without a task edit", async (t) => {
  const review = await deciding(t, kept(2), "review");
  const decision = () => [review.memo.queue[0].tier, review.memo.queue[0].decide, review.memo.counts.decide];
  assert.deepEqual(decision(), ["in_review", false, 0]);
  assert.deepEqual(review.marks(), { glyph: "refresh", decide: false, dots: "••", asks: null });
  await review.answer("running");
  assert.deepEqual(decision(), ["pending", true, 1]);
  assert.deepEqual(review.marks(), { glyph: "leaf", decide: true, dots: "••", asks: "Bob asks at 2" });
  await review.answer("failed");
  assert.deepEqual(decision(), ["in_review", false, 0]);
  assert.equal("decideHeld" in review.memo.queue[0], false, "the queue's shape is public");
  assert.equal([...review.plugin.freshnessNoteCache.values()].flatMap((note) => note.fullEvaluated)
    .every((evaluated) => evaluated.decide === true && !("decideHeld" in evaluated)), true, "the cache is not held");
});

test("an email row at its limit rebuilds the queue as its agent starts and stops waiting", async (t) => {
  const review = await deciding(t, kept(2, "[[mail/ada]] "), "running", { notes: ADA });
  const seen = [];
  const look = () => {
    const [entry] = review.memo.queue;
    seen.push([entry.tier, entry.baseTier, entry.agent, entry.decide, review.memo.counts.decide]);
  };
  look();
  let { agentGen } = review;
  for (const state of ["review", "running"]) {
    await review.answer(state);
    assert.equal(review.agentGen, agentGen += 1, state);
    look();
  }
  assert.deepEqual(seen, [
    ["gmail", "pending", null, true, 1],
    ["gmail", "pending", null, false, 0],
    ["gmail", "pending", null, true, 1],
  ]);
  // Another waiting state leaves the held decision as it is.
  await review.answer("review");
  ({ agentGen } = review);
  await review.answer("needs_you");
  assert.equal(review.agentGen, agentGen);
});

test("an email row below its limit repaints its mark and rebuilds nothing", async (t) => {
  const review = await deciding(t, kept(1, "[[mail/ada]] "), "running", { notes: ADA });
  const { agentGen, memo, plugin } = review;
  assert.deepEqual(review.marks(), { glyph: "refresh", decide: false, dots: "•", asks: "Bob asks at 2" });
  // An agent note is no task, so Tasks keeps its own list.
  review.vault.frozenTasks = review.vault.tasks();
  let repaints = 0;
  plugin.refreshFreshnessMarkEditors = () => { repaints += 1; };
  await review.answer("review");
  assert.deepEqual([review.agentGen, review.memo === memo, repaints], [agentGen, true, 1]);
  assert.deepEqual(review.marks(), { glyph: "refresh", decide: false, dots: "•", asks: null });
  await review.answer("running");
  assert.deepEqual([review.agentGen, repaints], [agentGen, 2]);
  assert.equal(review.marks().asks, "Bob asks at 2");
});

test("a mark in REVIEW stops saying when Bob asks, at every count and after a stamp", async (t) => {
  const zero = { freshness: { decay: { pending_keeps: 0 } } };
  const stamped = kept(1).replace("2026-12-20", TODAY);
  for (const [line, options, waiting, running] of [
    [kept(1), {}, ["refresh", "•", null], ["refresh", "•", "Bob asks at 2"]],
    [stamped, {}, ["check", "•", null], ["check", "•", "Bob asks at 2"]],
    [kept(1), { config: zero }, ["refresh", "•", null], ["leaf", "•", "Bob asks every review"]],
    [row("Never kept", "ann"), { config: zero }, ["refresh", null, null], ["leaf", null, null]],
    // An older Navigation cannot ask, so neither mark promises it.
    [kept(2), { card: 2 }, ["refresh", "••", null], ["refresh", "••", null]],
  ]) {
    t.mock.timers.reset();
    const review = await deciding(t, line, "review", options);
    const look = () => { const { glyph, dots, asks } = review.marks(); return [glyph, dots, asks]; };
    assert.deepEqual(look(), waiting, line);
    await review.answer("running");
    assert.deepEqual(look(), running, line);
  }
});

test("only a [/] mark is held, and a failed lookup holds none", async (t) => {
  const next = await deciding(t, kept(3).replace("[/]", "[*]"), "review");
  assert.deepEqual([next.marks().glyph, next.memo.counts.decide], ["leaf", 1]);
  t.mock.timers.reset();
  const { plugin, marks } = await deciding(t, kept(2), "review");
  plugin.reviewLaneRow = () => { throw new Error("no metadata"); };
  assert.equal(marks().glyph, "leaf");
});

// --- Readers of the memo ------------------------------------------------------------

test("one task asks the same question as the queue, inside the snapshot or outside it", async (t) => {
  const { plugin, vault } = await walking(t, WALK);
  const task = vault.tasks().find(({ path: notePath }) => notePath === "b.md");
  assert.equal(plugin.apiFreshnessTier(task), "in_review");
  assert.equal(plugin.apiFreshnessRank(task), 1);
  assert.equal(plugin.apiFreshnessIsDue(task), true);
  const stray = { ...task, lineNumber: 40 };
  const { tier, baseTier } = plugin.freshnessEvaluatedFor(stray);
  assert.deepEqual([tier, baseTier], ["in_review", "pending"]);
  plugin.reviewLaneRow = () => { throw new Error("no metadata"); };
  assert.equal(plugin.freshnessEvaluatedFor(stray).tier, "pending");
});

test("answering a REVIEW row lowers its group's count and renumbers the rest", async (t) => {
  const { memo } = await walking(t, { ...WALK, "agents/2026/ann.md": agent("ann", "failed") });
  const [, first] = memo.queue;
  assert.equal(rowKey(first), "a.md:1");
  const next = h.freshnessProjectAnswered(memo, [{ key: first.key, text: first.originalMarkdown, at: NOW }], { now: NOW });
  const count = ({ counts }) => [counts.walk, counts.inReviewDue, counts.byTier.in_review, counts.pendingDue];
  assert.deepEqual([count(memo), count(next)], [[4, 2, 2, 0], [3, 1, 1, 0]]);
  const left = next.queue[1];
  assert.deepEqual([rowKey(left), left.rank, left.tierRank, left.tierTotal, left.agent.name], ["b.md:1", 2, 1, 1, "bob"]);
});

// --- Footer ----------------------------------------------------------------------------

test("the footer lists REVIEW before WIP, and says who waits on the current row", async (t) => {
  const review = await walking(t, { ...WALK, "agents/2026/ann.md": agent("ann", "failed") });
  const options = { navAvailable: true, todayText: TODAY, now: new Date(NOW) };
  const off = h.freshnessFooterView(review.memo, options);
  assert.equal(off.dueText, "Review 4 due");
  assert.equal(off.contextText, "4 commitments");
  assert.equal(off.groupsText, "NEW 1 · REVIEW 2 · NEXT 1");
  const on = h.freshnessFooterView(review.memo, { ...options, current: review.memo.queue[1] });
  assert.equal(on.dueText, "Review 2/4");
  assert.equal(on.contextText, "REVIEW 1/2");
  assert.equal(on.detailText, "ann · failed · 2h");
  assert.equal(on.groupsText, "NEW 1 · NEXT 1");
  assert.equal(on.current.tier, "in_review");
  assert.match(on.tooltip, /Review 2\/4 · REVIEW 1\/2 · ann · failed · 2h/);
  assert.match(on.tooltip, /Still pending\? Ctrl\+Alt\+F keep · Alt\+N release/);
  assert.match(on.ariaLabel, /REVIEW 1\/2/);
  assert.equal(on.answer, null);
});

test("counts from an older reader still show a REVIEW group", () => {
  const view = h.freshnessFooterView(
    { counts: { inReviewDue: 2, pendingDue: 1 }, queue: [{ tier: "in_review" }], tasksAvailable: true },
    { navAvailable: true, todayText: TODAY },
  );
  assert.equal(view.dueText, "Review 3 due");
  assert.equal(view.groupsText, "REVIEW 2 · WIP 1");
  const status = h.freshnessStatusView({ inReviewDue: 2, pendingDue: 1 });
  assert.match(status.text, / 0 projects · 2 review · 0 ref · 1 pending /);
  assert.match(status.tooltip, /^Walk 3 .* · REVIEW 2 · REF 0 · PENDING 1 /);
  assert.equal(status.mode, "due");
});

test("the shown age moves with the minute, only while a REVIEW row shows one", async (t) => {
  const { plugin, ticks } = await walking(t, WALK);
  let paints = 0;
  plugin.scheduleFreshnessStatusBar = () => { paints += 1; };
  const tick = ticks.get("agent-walk");
  for (const [tier, want] of [["pending", 0], ["in_review", 1]]) {
    plugin.freshnessFooterLastView = { current: { tier } };
    paints = 0;
    tick();
    assert.equal(paints, want, tier);
  }
  plugin.freshnessFooterLastView = null;
  tick();
});

test("an agent's name is painted as one line of plain text", async (t) => {
  const { memo } = await walking(t, {
    "a.md": row("Alpha", "ann"),
    "agents/2026/ann.md": agent("\u202e<b>Ann</b>\u0007 \u2028 two\nthree", "failed"),
  });
  assert.equal(words(memo.queue[0]), "<b>Ann</b> two three · failed · 2h");
});

test("the eye is the checkbox's, in flow, and blue like TICKS in both plugins", () => {
  const read = (plugin) => fs.readFileSync(path.join(__dirname, `../plugins/${plugin}/styles.css`), "utf8");
  const ledger = read("bob-ledger-tools");
  assert.match(ledger, /\.bob-freshness \[data-review-tier="in_review"\] \{\s*--bob-review-glyph: var\(--bob-review-eye\);/);
  assert.match(ledger, /::before,\s*\.bob-freshness-context:is\([^{]*\[data-review-tier="in_review"\][^)]*\)::after \{\s*content: "";\s*flex: none;\s*width: 1\.1em;/);
  assert.match(ledger, /\[data-review-tier="in_review"\],\s*\.bob-freshness \[data-review-tier="tickler"\] \{\s*--bob-review-hue: var\(--color-blue, #086ddd\)/);
  assert.match(read("bob-navigation-hotkeys"), /\[data-attention-tier="in_review"\] \{ --bob-review-attention: var\(--color-blue, #086ddd\)/);
});
