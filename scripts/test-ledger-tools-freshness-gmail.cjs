// The GMAIL review group: the GM vectors from bob-cli `docs/freshness.md`
// §10, run through the real memo on a small in-memory vault, then what the
// vectors cannot say: how the group follows mail as it changes, what happens
// when mail cannot be read, and what the footer paints. The two decided
// defaults (stale email moves, a lane row moves only for a reply) are GM2,
// GM3 and GM5.
process.env.TZ = "America/New_York";
process.env.XDG_CONFIG_HOME = "/definitely/missing/freshness-gmail-test";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { BOB_CLI_SKIP, bobCliFixturePath } = require("./bob-cli-checkout.cjs");
const { El, LedgerToolsPlugin, Platform, Vault, flush, mail } = require("./gmail-tasks-harness.cjs");
const h = LedgerToolsPlugin.helpers;

const FIXTURE_PATH = path.join(__dirname, "fixtures/freshness_gmail/vectors.json");
const { defaults, cases } = JSON.parse(fs.readFileSync(FIXTURE_PATH, "utf8"));
const NOW = Date.parse(defaults.now);
const TODAY = defaults.today;

const rowKey = (row) => `${row.path}:${row.line}`;

// A plugin with the review memo and the mail index, but no pill unless asked.
// `planned` rows are on Today.
function reviewOn(t, notes, { planned = [], pill = false, ready = true } = {}) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: NOW });
  const vault = new Vault(notes);
  const plugin = new LedgerToolsPlugin(vault.app);
  plugin.isTodayCacheReady = () => true;
  plugin.isTodayTask = (task) => planned.includes(`${task.path}:${task.lineNumber + 1}`);
  plugin.addStatusBarItem = () => new El("div");
  const ticks = new Map();
  plugin.subscribeMinuteTick = (name, run) => ticks.set(name, run);
  plugin.unsubscribeMinuteTick = (name) => ticks.delete(name);
  let reloads = 0;
  vault.app.workspace.trigger = () => { reloads += 1; };
  let evaluatedNotes = 0;
  const evaluateNote = plugin.freshnessEvaluateNoteTasks;
  plugin.freshnessEvaluateNoteTasks = function counted(...args) {
    evaluatedNotes += 1;
    return evaluateNote.apply(this, args);
  };
  plugin.setupGmailTasksIndex();
  if (pill) plugin.setupGmailTasksIndicator();
  const review = {
    vault,
    plugin,
    ticks,
    get reloads() { return reloads; },
    get evaluatedNotes() { return evaluatedNotes; },
    get mailGen() { return plugin.freshnessMailGen || 0; },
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
  if (ready) vault.layoutReady();
  return review;
}

// A vector as a vault: its rows at their lines, blank lines between.
function vectorVault(vector) {
  const files = new Map();
  for (const row of vector.rows) {
    const lines = files.get(row.path) || [];
    assert.ok(lines.length < row.line, `${vector.id} ${rowKey(row)} overlaps`);
    while (lines.length < row.line - 1) lines.push("");
    lines.push(row.text, ...(row.children || []));
    files.set(row.path, lines);
  }
  const text = Object.fromEntries([...files].map(([name, lines]) => [name, lines.join("\n")]));
  return { ...defaults.notes, ...vector.notes, ...text };
}

async function vectorReview(t, vector, options = {}) {
  const planned = vector.rows.filter((row) => row.today).map(rowKey);
  const review = reviewOn(t, vectorVault(vector), { planned, ...options });
  if (vector.config) {
    const block = Object.fromEntries(vector.config.trim().split("\n").slice(1)
      .map((line) => line.trim().split(": ")).map(([key, value]) => [key, JSON.parse(value)]));
    review.plugin.freshnessConfigSnapshot = () => ({ config: h.coerceFreshnessConfig(block).config, invalid: false });
  }
  await review.settle();
  review.plugin.freshnessEnsureMemo();
  return review.settle();
}

// --- Vectors ------------------------------------------------------------------

test("the GMAIL vectors are a byte-for-byte copy of bob-cli's", { skip: BOB_CLI_SKIP }, () => {
  assert.deepEqual(fs.readFileSync(FIXTURE_PATH), fs.readFileSync(bobCliFixturePath("freshness_gmail", "vectors.json")));
});

for (const vector of cases) {
  test(`${vector.id} ${vector.summary}`, async (t) => {
    const { plugin } = await vectorReview(t, vector);
    const { queue, counts } = plugin.freshnessMemo;
    assert.deepEqual(queue.map(rowKey), vector.order);
    const actual = Object.fromEntries(queue.map((entry) => {
      const got = { tier: entry.tier, decide: entry.decide };
      if (entry.tier !== "gmail") {
        assert.equal(entry.baseTier, entry.tier);
        assert.equal(entry.mail, null);
        return [rowKey(entry), got];
      }
      const { note, who, turnSince, reply } = entry.mail;
      const view = plugin.apiFreshnessReviewEntryView(entry, { todayText: TODAY, now: new Date(NOW) });
      assert.equal(view.detail, view.compact);
      return [rowKey(entry), {
        ...got,
        base_tier: entry.baseTier,
        mail: { note, who, turn_since: turnSince, reply },
        words: view.detail,
      }];
    }));
    assert.deepEqual(actual, vector.expect);
    if (!vector.counts) return;
    assert.deepEqual({
      due: counts.due, new: counts.new, resurfaced: counts.resurfaced, rotten: counts.rotten,
      next_due: counts.nextDue, gmail_due: counts.gmailDue, walk: counts.walk,
    }, vector.counts);
  });
}

test("every GMAIL row is in the envelope's snapshot, and both say the same words", async (t) => {
  let seen = 0;
  for (const vector of cases) {
    t.mock.timers.reset();
    const { plugin } = await vectorReview(t, vector, { pill: true });
    const { news, due } = plugin.gmailTasksSnapshot;
    const phrases = new Map([...news, ...due].map((item) => [`${item.path}:${item.line + 1}`, item.phrase]));
    for (const entry of plugin.freshnessMemo.queue.filter(({ tier }) => tier === "gmail")) {
      const phrase = phrases.get(rowKey(entry));
      assert.ok(phrase, `${vector.id} ${rowKey(entry)} is not in the envelope`);
      assert.equal(h.freshnessReviewEntryView(entry, { todayText: TODAY }).detail.replace(/ · in (WIP|NEXT)$/, ""), phrase);
      seen += 1;
    }
  }
  assert.ok(seen > 20, `only ${seen} rows compared`);
});

// GMAIL regroups and never adds. A lookup that fails is the overlay off.
test("a failed mail lookup leaves every row, count and answer as they were, in its base group", async (t) => {
  let moved = 0;
  for (const vector of cases) {
    t.mock.timers.reset();
    const { plugin } = await vectorReview(t, vector);
    const on = plugin.freshnessMemo;
    plugin.gmailTasksWiresOf = () => { throw new Error("no metadata"); };
    plugin.freshnessMailGen += 1;
    const off = plugin.freshnessEnsureMemo();
    assert.notEqual(on, off);
    const byKey = new Map(off.queue.map((entry) => [entry.key, entry]));
    assert.equal(byKey.size, on.queue.length, vector.id);
    for (const entry of on.queue) {
      const base = byKey.get(entry.key);
      assert.equal(base.tier, entry.baseTier, vector.id);
      assert.deepEqual(
        { ...base, tier: 0, tierLabel: 0, mail: 0, rank: 0, tierRank: 0, tierTotal: 0 },
        { ...entry, tier: 0, tierLabel: 0, mail: 0, rank: 0, tierRank: 0, tierTotal: 0 },
        vector.id,
      );
      moved += entry.tier === base.tier ? 0 : 1;
    }
    const groups = { byTier: 0, gmailDue: 0, pendingDue: 0, nextDue: 0 };
    assert.deepEqual({ ...off.counts, ...groups }, { ...on.counts, ...groups }, vector.id);
    assert.equal(off.counts.byTier.gmail, 0);
  }
  assert.ok(moved > 20, `the vectors must move rows: ${moved}`);
});

// --- Mail changes ----------------------------------------------------------------

const WAITING = mail("Ada", "theirs", "2026-12-12T09:00:00-05:00");
const REPLIED = mail("Ada", "yours", "2026-12-13T12:00:00-05:00");
const NEXT_ROW = "- [*] #task Lease [[mail/ada]] [fresh:: 2026-12-10]";
const LANE = { "job.md": NEXT_ROW, "other.md": "- [ ] #task Paint" };

async function walking(t, notes, options) {
  const review = await reviewOn(t, notes, options).settle();
  review.plugin.freshnessEnsureMemo();
  return review.settle();
}

test("a reply that lands mid-walk moves the row to GMAIL, and evaluates no note again", async (t) => {
  const review = await walking(t, { ...LANE, "mail/ada.md": WAITING });
  assert.deepEqual(review.tiers(), ["new other.md:1", "next job.md:1"]);
  const { mailGen, reloads, evaluatedNotes } = review;
  review.vault.edit("mail/ada.md", REPLIED);
  await review.settle();
  assert.deepEqual(review.tiers(), ["gmail job.md:1", "new other.md:1"]);
  assert.equal(review.mailGen, mailGen + 1);
  assert.equal(review.reloads, reloads + 1, "open queries read the new order once");
  assert.equal(review.evaluatedNotes, evaluatedNotes, "the per-note cache still stands");
  assert.equal([...review.plugin.freshnessNoteCache.values()].flatMap((note) => note.fullEvaluated)
    .some((evaluated) => evaluated.tier === "gmail"), false, "and never holds the overlay");
  review.vault.remove("mail/ada.md");
  await review.settle();
  assert.deepEqual(review.tiers(), ["new other.md:1", "next job.md:1"]);
});

test("only the facts the review reads bump the mail generation", async (t) => {
  const review = await walking(t, { ...LANE, "mail/ada.md": REPLIED });
  const { mailGen } = review;
  const memo = review.plugin.freshnessMemo;
  review.vault.edit("mail/ada.md", { ...REPLIED, subject: "Lease", unread: 3 });
  review.vault.edit("other.md", "- [ ] #task Paint\n\nprose");
  await review.settle();
  assert.equal(review.mailGen, mailGen);
  assert.equal(review.plugin.freshnessMemo, memo);
  // Several mail notes changing in one sync are one bump.
  review.vault.edit("mail/ada.md", { ...REPLIED, who: "Ada B" });
  review.vault.edit("mail/bo.md", mail("Bo", "yours", "2026-12-13T12:00:00-05:00"));
  await review.settle();
  assert.equal(review.mailGen, mailGen + 1);
  assert.equal(review.plugin.freshnessMemo.queue[0].mail.who, "Ada B");
});

test("a mail change during a rebuild joins it and keeps its evaluations", async (t) => {
  const review = await walking(t, { ...LANE, "mail/ada.md": WAITING });
  const { plugin, vault, evaluatedNotes } = review;
  plugin.freshnessSliceNoteBound = 1;
  vault.edit("other.md", "- [ ] #task Paint the door");
  plugin.freshnessTasksGen = (plugin.freshnessTasksGen || 0) + 1;
  plugin.freshnessRequestBackgroundMemo();
  assert.ok(plugin.freshnessSliceJob);
  vault.notes.set("mail/ada.md", REPLIED);
  plugin.freshnessMailChanged();
  await review.settle();
  assert.deepEqual(review.tiers(), ["gmail job.md:1", "new other.md:1"]);
  assert.equal(plugin.freshnessSliceJob, null);
  assert.equal(review.evaluatedNotes, evaluatedNotes + 1, "only the edited note");
});

const CHILD_ROW = "- [*] #task Lease [fresh:: 2026-12-10]";
const CHILD = `${CHILD_ROW}\n  - [[mail/ada]]`;

test("a child bullet's wire counts when it is added, kept, retargeted and removed", async (t) => {
  const review = await walking(t, { "job.md": CHILD_ROW, "mail/ada.md": REPLIED, "mail/bo.md": WAITING });
  assert.deepEqual(review.tiers(), ["next job.md:1"]);
  const edit = async (text) => {
    const { mailGen } = review;
    review.vault.edit("job.md", text);
    // Tasks reads the note again too, but its cache holds no child bullet.
    review.plugin.freshnessTasksGen = (review.plugin.freshnessTasksGen || 0) + 1;
    review.plugin.freshnessRequestBackgroundMemo();
    await review.settle();
    return [review.tiers()[0], review.mailGen - mailGen];
  };
  assert.deepEqual(await edit(CHILD), ["gmail job.md:1", 1]);
  assert.deepEqual(await edit(`${CHILD}\n  - a note\n\nprose`), ["gmail job.md:1", 0]);
  assert.deepEqual(await edit(`\n${CHILD.replace("[[mail/ada]]", "[[mail/ada|Ada]]")}`), ["gmail job.md:2", 0]);
  assert.deepEqual(await edit(`\n${CHILD.replace("Lease", "Lease now")}`), ["gmail job.md:2", 0]);
  assert.deepEqual(await edit(CHILD.replace("mail/ada", "mail/bo")), ["next job.md:1", 1]);
  assert.deepEqual(await edit(CHILD), ["gmail job.md:1", 1]);
  assert.deepEqual(await edit(CHILD_ROW), ["next job.md:1", 1]);
});

test("a row waits in its base group while its bullets are first read, then keeps its group through later reads", async (t) => {
  const review = reviewOn(t, { "job.md": CHILD, "mail/ada.md": REPLIED }, { ready: false });
  review.vault.holdReads = true;
  review.plugin.freshnessEnsureMemo();
  assert.deepEqual(review.tiers(), ["next job.md:1"], "before the layout is ready");
  review.vault.layoutReady();
  await review.settle();
  assert.equal(review.vault.held.length, 1);
  assert.deepEqual(review.tiers(), ["next job.md:1"], "while the bullet is unread");
  review.vault.held.splice(0).forEach((release) => release());
  await review.settle();
  assert.deepEqual(review.tiers(), ["gmail job.md:1"]);
  const { mailGen } = review;
  review.vault.edit("job.md", `${CHILD}\n`);
  await review.settle();
  assert.equal(review.vault.held.length, 1);
  review.plugin.freshnessMailGen += 1;
  review.plugin.freshnessEnsureMemo();
  assert.deepEqual(review.tiers(), ["gmail job.md:1"], "the last read stands during a new one");
  review.vault.held.splice(0).forEach((release) => release());
  await review.settle();
  assert.equal(review.mailGen, mailGen + 1, "a read that changes nothing bumps nothing");
});

test("a note that cannot be read leaves its rows in their base group until a retry works", async (t) => {
  const review = reviewOn(t, { "job.md": CHILD, "mail/ada.md": REPLIED }, { ready: false });
  review.vault.failReads = true;
  review.vault.layoutReady();
  await review.settle();
  review.plugin.freshnessEnsureMemo();
  assert.deepEqual(review.tiers(), ["next job.md:1"]);
  review.vault.failReads = false;
  review.ticks.get("gmail-tasks-index")();
  await review.settle();
  assert.deepEqual(review.tiers(), ["gmail job.md:1"]);
  review.vault.failReads = true;
  review.vault.edit("job.md", `${CHILD}\n`);
  await review.settle();
  assert.deepEqual(review.tiers(), ["next job.md:1"]);
});

test("the group needs no pill: it works on mobile and while the pill is hidden", async (t) => {
  t.after(() => { Platform.isDesktopApp = true; });
  for (const desktop of [false, true]) {
    t.mock.timers.reset();
    Platform.isDesktopApp = desktop;
    const review = reviewOn(t, { "job.md": CHILD, "mail/ada.md": WAITING }, { pill: true });
    if (desktop) review.plugin.gmailTasksEnabled = false;
    assert.equal(Boolean(review.plugin.gmailTasksEl), desktop);
    await review.settle();
    review.plugin.freshnessEnsureMemo();
    review.vault.edit("mail/ada.md", REPLIED);
    await review.settle();
    assert.deepEqual(review.tiers(), ["gmail job.md:1"], `desktop ${desktop}`);
  }
});

test("mounting the status bar starts the index on every platform, once", (t) => {
  t.after(() => { Platform.isDesktopApp = true; });
  Platform.isDesktopApp = false;
  const plugin = new LedgerToolsPlugin(new Vault({}).app);
  plugin.setupStatusBarItems();
  const index = plugin.gmailTasksIndex;
  assert.ok(index instanceof Map);
  plugin.setupGmailTasksIndex();
  assert.equal(plugin.gmailTasksIndex, index);
  assert.equal(plugin.app.workspace && plugin.gmailTasksEl, undefined);
});

// --- Readers of the memo ------------------------------------------------------------

test("one task asks the same question as the queue, inside the snapshot or outside it", async (t) => {
  const review = await walking(t, { ...LANE, "mail/ada.md": REPLIED });
  const { plugin } = review;
  const [task] = review.vault.tasks();
  assert.equal(plugin.apiFreshnessTier(task), "gmail");
  assert.equal(plugin.apiFreshnessRank(task), 0);
  assert.equal(plugin.apiFreshnessIsDue(task), true);
  const stray = { ...task, lineNumber: 40 };
  const { tier, baseTier } = plugin.freshnessEvaluatedFor(stray);
  assert.deepEqual([tier, baseTier], ["gmail", "next"]);
  plugin.gmailTasksWiresOf = () => { throw new Error("no metadata"); };
  assert.equal(plugin.freshnessEvaluatedFor(stray).tier, "next");
});

test("the public counts keep every group's count when the memo cannot be built", () => {
  const plugin = new LedgerToolsPlugin(new Vault({}).app);
  plugin.freshnessEnsureMemo = () => { throw new Error("broken"); };
  const counts = plugin.apiFreshnessCounts();
  assert.equal(counts.gmailDue, 0);
  assert.equal(counts.inReviewDue, 0);
  assert.equal(counts.refDue, 0);
  assert.deepEqual(Object.keys(counts.byTier), [
    "pre", "gmail", "new", "projects", "in_review", "ref", "pending", "next", "recurring", "tickler", "rotten", "post",
  ]);
});

const MIXED = {
  "a.md": "- [ ] #task Stale [[mail/ada]] [fresh:: 2026-12-10]",
  "b.md": "- [ ] #task Unconfirmed [[mail/bo]]",
  "c.md": "- [ ] #task #awaiting_reply Nudge [[mail/bo]] [fresh:: 2026-12-14] [scheduled:: 2026-12-20]",
  "d.md": "- [ ] #task Plain new",
  "e.md": "- [ ] #task Plain stale [fresh:: 2026-12-10]",
  "f.md": "- [ ] #task Plain due [fresh:: 2026-12-14] [scheduled:: 2026-12-20]",
  "mail/ada.md": REPLIED,
  "mail/bo.md": mail("Bo", "theirs", "2026-12-20T09:00:00-05:00"),
};

test("answering a row lowers the count its own state fed, not its group's", async (t) => {
  const { plugin } = await walking(t, MIXED);
  const memo = plugin.freshnessMemo;
  const count = ({ counts }) => [counts.walk, counts.gmailDue, counts.new, counts.resurfaced, counts.rotten];
  assert.deepEqual(count(memo), [6, 3, 2, 2, 2]);
  const answered = (key) => {
    const entry = memo.queue.find((candidate) => rowKey(candidate) === key);
    return h.freshnessProjectAnswered(memo, [{ key: entry.key, text: entry.originalMarkdown, at: NOW }]);
  };
  assert.deepEqual(count(answered("a.md:1")), [5, 2, 2, 2, 1]);
  assert.deepEqual(count(answered("b.md:1")), [5, 2, 1, 2, 2]);
  assert.deepEqual(count(answered("c.md:1")), [5, 2, 2, 1, 2]);
  assert.deepEqual(count(answered("d.md:1")), [5, 3, 1, 2, 2]);
  assert.deepEqual(answered("a.md:1").queue.map((entry) => [entry.tier, entry.tierRank, entry.tierTotal]).slice(0, 2),
    [["gmail", 1, 2], ["gmail", 2, 2]]);
});

// --- Footer ----------------------------------------------------------------------------

async function footer(t, notes, key, options = {}) {
  const { plugin } = await walking(t, notes);
  const memo = plugin.freshnessMemo;
  const current = memo.queue.find((entry) => rowKey(entry) === key) || null;
  return h.freshnessFooterView(memo, {
    current, navAvailable: true, todayText: TODAY, now: new Date(NOW), ...options,
  });
}

test("the footer lists GMAIL before NEW, and says why the current row is there", async (t) => {
  const off = await footer(t, MIXED, null);
  assert.equal(off.dueText, "Review 6 due");
  assert.equal(off.groupsText, "GMAIL 3 · NEW 1 · TICKS 1 · ROTTEN 1");
  assert.deepEqual(off.groups.filter((group) => group.boundary).map((group) => group.key), ["rotten"]);
  t.mock.timers.reset();
  const on = await footer(t, MIXED, "a.md:1");
  assert.equal(on.dueText, "Review 1/6");
  assert.equal(on.contextText, "GMAIL 1/3");
  assert.equal(on.detailText, "↩ Ada · 9d");
  assert.equal(on.current.tier, "gmail");
  assert.match(on.tooltip, /Review 1\/6 · GMAIL 1\/3 · ↩ Ada · 9d/);
  assert.match(on.ariaLabel, /GMAIL 1\/3/);
});

test("a lane row in GMAIL names its lane and keeps the lane's question", async (t) => {
  const review = await walking(t, { ...LANE, "mail/ada.md": REPLIED });
  const [entry] = review.plugin.freshnessMemo.queue;
  const view = h.freshnessReviewEntryView(entry, { todayText: TODAY, now: new Date(NOW) });
  assert.equal(view.tier, "gmail");
  assert.equal(view.detail, "↩ Ada · 9d · in NEXT");
  assert.match(view.actionHint, /^Still next\? Ctrl\+Alt\+F keep · Alt\+N release/);
  const pending = h.freshnessReviewEntryView({ ...entry, baseTier: "pending" }, { todayText: TODAY, now: new Date(NOW) });
  assert.match(pending.actionHint, /^Still pending\?/);
  assert.equal(h.freshnessReviewEntryView({ ...entry, baseTier: "rotten" }).actionHint, h.freshnessReviewEntryView({ ...entry, tier: "rotten", baseTier: "rotten" }).actionHint);
});

test("the answer chip follows the base group", async (t) => {
  const decay = {
    ok: true, kind: "decay", compact: "Alt+P decay P2→P3", detail: "Alt+P: decay P2 → P3",
    parts: { keyLabel: "Alt+P", verb: "decay", fromLabel: "P2", toLabel: "P3", step: null, limit: null },
  };
  const chip = async (key) => {
    t.mock.timers.reset();
    return (await footer(t, MIXED, key, { quickRoll: decay })).answer;
  };
  const plain = await chip("f.md:1");
  assert.ok(plain, "a TICKS row has a chip");
  const { key: plainKey, ...look } = plain;
  const { key, ...nudge } = await chip("c.md:1");
  assert.notEqual(key, plainKey);
  assert.deepEqual(nudge, look, "an email nudge has the same one, in the same hue");
  assert.equal(nudge.tier, "tickler");
  for (const other of ["a.md:1", "b.md:1", "d.md:1", "e.md:1"]) assert.equal(await chip(other), null, other);
});

test("a sender is painted as one line of plain text", async (t) => {
  const review = await walking(t, {
    "job.md": "- [ ] #task Reply [[mail/ada]] [fresh:: 2026-12-10]",
    "mail/ada.md": mail("\u202e<b>Ada</b>\u0007 [x:: 1]\nsecond", "yours", "2026-12-13T12:00:00-05:00"),
  });
  const [entry] = review.plugin.freshnessMemo.queue;
  assert.equal(entry.mail.who, "<b>Ada</b> [x: 1]");
  assert.equal(h.freshnessReviewEntryView(entry, { todayText: TODAY, now: new Date(NOW) }).detail, "↩ <b>Ada</b> [x: 1] · 9d");
});

test("the envelope glyph is in flow, silent, and red like NEW in both plugins", () => {
  const read = (plugin) => fs.readFileSync(path.join(__dirname, `../plugins/${plugin}/styles.css`), "utf8");
  const ledger = read("bob-ledger-tools");
  assert.match(ledger, /\.bob-freshness \[data-review-tier="gmail"\] \{\s*--bob-review-glyph: url\(/);
  const rule = /\.bob-freshness-group:is\(\[data-review-tier="gmail"\][^)]*\)::before,\s*\.bob-freshness-context:is\(\[data-review-tier="gmail"\][^)]*\)::after \{([^}]*)\}/.exec(ledger);
  assert.ok(rule);
  assert.match(rule[1], /content: "";/);
  assert.match(rule[1], /flex: none;\s*width: 1\.1em;/);
  assert.match(rule[1], /mask: var\(--bob-review-glyph\)/);
  assert.doesNotMatch(rule[1], /position: absolute/);
  assert.match(ledger, /\[data-review-tier="gmail"\],\s*\.bob-freshness \[data-review-tier="new"\] \{\s*--bob-review-hue: var\(--color-red/);
  assert.match(read("bob-navigation-hotkeys"), /\[data-attention-tier="gmail"\] \{ --bob-review-attention: var\(--color-red/);
});
