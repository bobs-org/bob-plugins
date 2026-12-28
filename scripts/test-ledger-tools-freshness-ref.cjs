// The REF review group: the RF vectors from bob-cli `docs/freshness.md` §10,
// run through the real memo on a small in-memory vault, then what the vectors
// cannot say: how the group follows agents, tags and closed reports during a
// walk, and what the footer and the `s` mark paint.
process.env.TZ = "America/New_York";
process.env.XDG_CONFIG_HOME = "/definitely/missing/freshness-ref-test";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { BOB_CLI_SKIP, bobCliFixturePath } = require("./bob-cli-checkout.cjs");
const { bump, byKey, regroupHarness, rowKey } = require("./freshness-regroup-harness.cjs");
const { LedgerToolsPlugin, mail } = require("./gmail-tasks-harness.cjs");
const h = LedgerToolsPlugin.helpers;

const FIXTURE_PATH = path.join(
  __dirname, "../plugins/bob-ledger-tools/scripts/fixtures/freshness_ref/vectors.json",
);
const { defaults, cases } = JSON.parse(fs.readFileSync(FIXTURE_PATH, "utf8"));
const NOW = Date.parse(defaults.now);
const TODAY = defaults.today;
const { words, walking, vectorReview } = regroupHarness(defaults);

// --- Vectors ------------------------------------------------------------------

test("the REF vectors are a byte-for-byte copy of bob-cli's", { skip: BOB_CLI_SKIP }, () => {
  assert.deepEqual(fs.readFileSync(FIXTURE_PATH), fs.readFileSync(bobCliFixturePath("freshness_ref", "vectors.json")));
});

for (const vector of cases) {
  test(`${vector.id} ${vector.summary}`, async (t) => {
    const { memo } = await vectorReview(t, vector);
    assert.deepEqual(memo.queue.map(rowKey), vector.order);
    const actual = Object.fromEntries(memo.queue.map((entry) => {
      const got = { tier: entry.tier, decide: entry.decide };
      if (entry.baseTier !== entry.tier) got.base_tier = entry.baseTier;
      if (entry.tier === "ref") {
        assert.deepEqual([entry.tierLabel, entry.mail, entry.agent, entry.linkCh], ["REF", null, null, null]);
      }
      return [rowKey(entry), got];
    }));
    assert.deepEqual(actual, vector.expect);
    const { counts } = memo;
    assert.equal(counts.byTier.ref, counts.refDue);
    if (!vector.counts) return;
    assert.deepEqual({
      ref_due: counts.refDue, due: counts.due, new: counts.new, resurfaced: counts.resurfaced,
      rotten: counts.rotten, walk: counts.walk, decide: counts.decide,
    }, vector.counts);
  });
}

// REF regroups and never adds. The per-note cache holds the evaluations from
// before every overlay, and GMAIL and REVIEW laid over them are the walk
// without REF.
test("without REF every row, count and answer is as it was, in its base group", async (t) => {
  let moved = 0;
  for (const vector of cases) {
    t.mock.timers.reset();
    const { plugin, memo } = await vectorReview(t, vector);
    const { rows, config, evaluatedFullByIndex: on } = memo;
    const cached = new Map([...plugin.freshnessNoteCache.values()]
      .flatMap((note) => note.rows.map((row, index) => [row, note.fullEvaluated[index]])));
    const before = rows.map((row) => cached.get(row));
    const off = h.freshnessApplyReviewOverlays(
      rows,
      h.freshnessApplyGmailOverlays(rows, before, (row) => plugin.gmailTasksWiresOf(row), TODAY),
      plugin.reviewLaneWaitingOf(),
    );
    assert.ok(off.every((evaluated) => evaluated && evaluated.tier !== "ref"), "the cache never holds the overlay");
    off.forEach((without, index) => {
      if (on[index].tier !== "ref") return assert.deepEqual(on[index], without, vector.id);
      moved += 1;
      assert.deepEqual(on[index], { ...without, tier: "ref", baseTier: without.tier }, vector.id);
    });
    const walk = h.freshnessQueue(rows, TODAY, config, off);
    const answers = (queue) => queue
      .map((entry) => JSON.stringify([rowKey(entry), entry.baseTier, entry.dueOn, entry.decide, entry.state]))
      .sort();
    assert.deepEqual(answers(memo.queue), answers(walk), vector.id);
    const counts = h.freshnessCounts(rows, TODAY, config, off);
    const groups = { byTier: 0, refDue: 0, pendingDue: 0, nextDue: 0 };
    assert.deepEqual({ ...memo.counts, ...groups }, { ...counts, ...groups }, vector.id);
    assert.equal(counts.refDue, 0);
  }
  assert.ok(moved > 40, `the vectors must move rows: ${moved}`);
});

test("REF writes to no evaluation it is given, and hands back the same list when nothing moves", () => {
  const evaluated = [Object.freeze({ tier: "new" }), Object.freeze({ tier: "pre" }), Object.freeze({ tier: null })];
  Object.freeze(evaluated);
  const row = (rawLine) => ({ rawLine, tags: ["#task", "#ref"], blockId: null });
  const reading = evaluated.map(() => row("- [ ] #task #ref Read"));
  const moved = h.freshnessApplyRefOverlays(reading, evaluated);
  assert.deepEqual(moved, [{ tier: "ref", baseTier: "new" }, { tier: "pre" }, { tier: null }]);
  const work = evaluated.map(() => ({ ...row("- [ ] #task Work"), tags: ["#task"] }));
  assert.equal(h.freshnessApplyRefOverlays(work, evaluated), evaluated);
});

// --- During a walk -----------------------------------------------------------------

const agent = (name, state, extra = {}) =>
  ({ agent: name, run: `run-${name}`, state, state_since: "2026-12-28T10:00:00-05:00", evidence: 1, ...extra });
const READING = "- [/] #task #ref Report [[agents/2026/ann|🤖 ann]] [fresh:: 2026-12-27]";
const WALK = {
  "a.md": READING,
  "b.md": "- [ ] #task #ref New report ^ref-b",
  "c.md": "- [*] #task Work [fresh:: 2026-12-20]",
  "agents/2026/ann.md": agent("ann", "running"),
};

// An edit as Obsidian sends it: Tasks rereads the note, then the walk does.
async function edit(review, note, text) {
  review.vault.edit(note, text);
  bump(review.plugin, "freshnessTasksGen");
  review.plugin.freshnessRequestBackgroundMemo();
  await review.settle();
  return review.tiers();
}

test("a [/] reading task goes to REVIEW when its agent returns, and back to REF when it is sent on", async (t) => {
  const review = await walking(t, WALK);
  const waiting = ["ref b.md:1", "ref a.md:1", "next c.md:1"];
  assert.deepEqual(review.tiers(), waiting);
  const { agentGen, evaluatedNotes, reloads } = review;
  review.vault.edit("agents/2026/ann.md", agent("ann", "review"));
  await review.settle();
  assert.deepEqual(review.tiers(), ["in_review a.md:1", "ref b.md:1", "next c.md:1"]);
  assert.deepEqual([review.agentGen, review.reloads], [agentGen + 1, reloads + 1]);
  review.vault.edit("agents/2026/ann.md", agent("ann", "review", { change_request: "5a0c" }));
  await review.settle();
  assert.deepEqual(review.tiers(), waiting);
  assert.equal(review.evaluatedNotes, evaluatedNotes, "the per-note cache still stands");
});

test("an agent rebuilds nothing for a REF row out of another lane, or for a GMAIL row out of PENDING", async (t) => {
  const review = await walking(t, {
    ...WALK,
    "a.md": `${READING} [[mail/ada]]`,
    "b.md": "- [*] #task #ref Next report [[agents/2026/ann|🤖 ann]] [fresh:: 2026-12-20]",
    "mail/ada.md": mail("Ada", "yours", "2026-12-28T09:00:00-05:00"),
  });
  assert.deepEqual(review.tiers(), ["gmail a.md:1", "ref b.md:1", "next c.md:1"]);
  assert.equal(review.memo.queue[0].baseTier, "pending");
  const { agentGen, memo } = review;
  for (const state of ["review", "running", "failed"]) {
    review.vault.edit("agents/2026/ann.md", agent("ann", state));
    await review.settle();
  }
  assert.equal(review.agentGen, agentGen);
  assert.equal(review.memo, memo);
});

test("adding or removing #ref during a walk moves the row in and out of REF", async (t) => {
  const review = await walking(t, WALK);
  assert.deepEqual(await edit(review, "c.md", "- [*] #task #ref Work [fresh:: 2026-12-20]"),
    ["ref b.md:1", "ref a.md:1", "ref c.md:1"]);
  assert.deepEqual(await edit(review, "c.md", "- [*] #task Work on `#ref` tags [fresh:: 2026-12-20]"),
    ["ref b.md:1", "ref a.md:1", "next c.md:1"]);
  // Without the tag, a `^ref-…` ID is ordinary work.
  assert.deepEqual(await edit(review, "b.md", "- [ ] #task New report ^ref-b"),
    ["new b.md:1", "ref a.md:1", "next c.md:1"]);
});

test("a report that closes elsewhere leaves REF without moving the row under the cursor", async (t) => {
  const review = await walking(t, { ...WALK, "d.md": "- [*] #task #ref Later report [fresh:: 2026-12-20]" });
  const at = () => {
    const { rank, tierRank, tierTotal } = byKey(review.memo).get("d.md:1");
    return [rank, tierRank, tierTotal, review.memo.counts.refDue, review.memo.counts.walk];
  };
  assert.deepEqual(at(), [3, 3, 3, 3, 4]);
  assert.deepEqual(await edit(review, "b.md", "- [x] #task #ref New report [completion:: 2026-12-28] ^ref-b"),
    ["ref a.md:1", "ref d.md:1", "next c.md:1"]);
  assert.deepEqual(at(), [2, 2, 2, 2, 3]);
});

test("a note keeps its place in REF for the day while its rows are answered", async (t) => {
  const review = await walking(t, {
    "a.md": "- [ ] #task #ref Old [fresh:: 2026-12-01]\n- [ ] #task #ref New",
    "b.md": "- [/] #task #ref Pending [fresh:: 2026-12-20]",
  });
  assert.deepEqual(review.tiers(), ["ref a.md:2", "ref a.md:1", "ref b.md:1"]);
  assert.deepEqual(await edit(review, "a.md", `- [ ] #task #ref Old [fresh:: 2026-12-01]\n- [ ] #task #ref New [fresh:: ${TODAY}]`),
    ["ref a.md:1", "ref b.md:1"]);
});

// --- Readers of the memo ------------------------------------------------------------

test("one task asks the same question as the queue, inside the snapshot or outside it", async (t) => {
  const { plugin, vault } = await walking(t, WALK);
  const task = vault.tasks().find(({ path: notePath }) => notePath === "a.md");
  assert.equal(plugin.apiFreshnessTier(task), "ref");
  assert.equal(plugin.apiFreshnessIsDue(task), true);
  const { tier, baseTier } = plugin.freshnessEvaluatedFor({ ...task, lineNumber: 40 });
  assert.deepEqual([tier, baseTier], ["ref", "pending"]);
});

// The `s` mark, as Navigation Hotkeys receives it.
function mark(memo) {
  let sent;
  const walkMode = { version: 6, current: () => "w", setAttention: (type, value) => { sent = value; } };
  h.walkerFooterPushReviewAttention({ dependencyNavApi: () => ({ walkMode }) }, { legacy: false, mode: "w" }, memo);
  return sent;
}

test("with only REF due the footer and the s mark show it, and its last answer clears both", async (t) => {
  const { memo } = await walking(t, { "a.md": "- [ ] #task #ref Report [fresh:: 2026-12-01]" });
  const [entry] = memo.queue;
  const options = { navAvailable: true, todayText: TODAY, now: new Date(NOW) };
  const off = h.freshnessFooterView(memo, options);
  assert.deepEqual([off.dueText, off.contextText, off.groupsText], ["Review 1 due", "1 commitment", "REF 1"]);
  const { tier, label } = mark(memo);
  assert.equal(tier, "ref");
  assert.match(label, /^Review: 1 due · 1 commitment — REF first/);
  const after = h.freshnessProjectAnswered(memo, [{ key: entry.key, text: entry.originalMarkdown, at: NOW }], { now: NOW });
  const { counts } = after;
  assert.deepEqual([counts.refDue, counts.byTier.ref, counts.walk, counts.rotten], [0, 0, 0, 0]);
  assert.equal(h.walkerFooterReviewView(after, options).mode, "clear");
  assert.equal(mark(after), null);
});

// --- Footer ----------------------------------------------------------------------------

test("a REF row says why it is due, then its base group's own words", async (t) => {
  const { memo } = await walking(t, {
    "a.md": "- [ ] #task #ref New",
    "b.md": "- [/] #task #ref Pending [fresh:: 2026-12-27]",
    "c.md": "- [*] #task #ref Next",
    "d.md": "- [ ] #task #ref Back [fresh:: 2026-12-18] [scheduled:: 2026-12-20]",
    "e.md": "- [ ] #task #ref Rotten [fresh:: 2026-12-19]",
  });
  assert.deepEqual(memo.queue.map(words), [
    "new",
    "in WIP · confirmed yesterday",
    "in NEXT · never confirmed",
    "scheduled Dec 20",
    "rotten 2d · every 7d",
  ]);
  const view = (entry) => h.freshnessReviewEntryView(entry, { todayText: TODAY, now: new Date(NOW) });
  for (const entry of memo.queue) assert.equal(view(entry).compact, view(entry).detail, "the footer shows it all");
  assert.match(view(memo.queue[1]).actionHint, /^Still pending\? Ctrl\+Alt\+F keep · Alt\+N release/);
  assert.equal(view(memo.queue[4]).actionHint, "");
  assert.deepEqual([view(memo.queue[4]).tier, view(memo.queue[4]).label], ["ref", "REF"]);
});

test("the footer lists REF between REVIEW and WIP", async (t) => {
  const { memo } = await walking(t, {
    ...WALK,
    "d.md": "- [/] #task Returned [[agents/2026/dan|🤖 dan]] [fresh:: 2026-12-20]",
    "e.md": "- [/] #task Work in progress [fresh:: 2026-12-20]",
    "agents/2026/dan.md": agent("dan", "failed"),
  });
  const options = { navAvailable: true, todayText: TODAY, now: new Date(NOW) };
  const off = h.freshnessFooterView(memo, options);
  assert.equal(off.groupsText, "REVIEW 1 · REF 2 · WIP 1 · NEXT 1");
  assert.equal(off.contextText, "5 commitments");
  const on = h.freshnessFooterView(memo, { ...options, current: byKey(memo).get("a.md:1") });
  assert.deepEqual([on.dueText, on.contextText, on.detailText], ["Review 3/5", "REF 2/2", "in WIP · confirmed yesterday"]);
  assert.equal(on.current.tier, "ref");
  assert.match(on.ariaLabel, /REF 2\/2/);
});

test("a returned reading task keeps its TICKS answer chip", async (t) => {
  const { memo } = await walking(t, { "d.md": "- [ ] #task #ref Back [fresh:: 2026-12-18] [scheduled:: 2026-12-20]" });
  const quickRoll = {
    ok: true, kind: "decay", compact: "Alt+P decay P2→P3", detail: "Alt+P: decay P2 → P3",
    parts: { keyLabel: "Alt+P", verb: "decay", fromLabel: "P2", toLabel: "P3", step: null, limit: null },
  };
  const view = h.freshnessFooterView(memo, {
    navAvailable: true, todayText: TODAY, now: new Date(NOW), current: memo.queue[0], quickRoll,
  });
  assert.deepEqual([view.answer.tier, view.answer.text], ["tickler", "Alt+P decay P2→P3"]);
});

test("counts from an older reader still show a REF group", () => {
  const view = h.freshnessFooterView(
    { counts: { refDue: 2, pendingDue: 1 }, queue: [{ tier: "ref" }], tasksAvailable: true },
    { navAvailable: true, todayText: TODAY },
  );
  assert.deepEqual([view.dueText, view.groupsText], ["Review 3 due", "REF 2 · WIP 1"]);
  const status = h.freshnessStatusView({ refDue: 2 });
  assert.match(status.text, / 0 review · 2 ref · 0 pending /);
  assert.match(status.tooltip, /^Walk 2 .* · REVIEW 0 · REF 2 · PENDING 0 /);
  assert.equal(status.mode, "due");
});

test("the book is the #ref tag's own glyph, in flow, and cyan like PRE in both plugins", () => {
  const read = (plugin) => fs.readFileSync(path.join(__dirname, `../plugins/${plugin}/styles.css`), "utf8");
  const ledger = read("bob-ledger-tools");
  assert.match(ledger, /\.bob-freshness \[data-review-tier="ref"\] \{\s*--bob-review-glyph: var\(--bob-ref-task-glyph\);/);
  assert.match(ledger, /::before,\s*\.bob-freshness-context:is\([^{]*\[data-review-tier="ref"\]\)::after \{\s*content: "";\s*flex: none;\s*width: 1\.1em;/);
  assert.match(ledger, /@media \(forced-colors: active\) \{\s*\.bob-freshness-group:is\([^{]*\[data-review-tier="ref"\]\)::after \{\s*forced-color-adjust: none;/);
  assert.match(ledger, /\[data-review-tier="pre"\],\s*\.bob-freshness \[data-review-tier="ref"\] \{\s*--bob-review-hue: var\(--color-cyan, #00bfbc\)/);
  assert.match(read("bob-navigation-hotkeys"), /\[data-attention-tier="ref"\][^{]*\{ --bob-review-attention: var\(--color-cyan, #00bfbc\)/);
});
