// REVIEW review rows in bob-navigation-hotkeys (`docs/freshness.md` §4 in
// bob-cli): the group only moves a due PENDING task whose agent waits on
// Bryan. Every answer key gives the same result as on the same row in PENDING,
// and the row's place, label, color, landing column, and journal group come
// from REVIEW.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const {
  notices, helpers, DATE, makePlugin, land, clearNotices,
} = require("./navigation-review-gestures-harness.cjs");
const { KEYS, ROLL_CONFIG, landOnRows, outcome, row } = require("./navigation-review-regroup-harness.cjs");

const NOW = Date.parse("2026-10-08T12:00:00Z");
const HINT = "Still pending? Ctrl+Alt+F keep · Alt+N release · Ctrl+Shift+Enter today";
// The emoji are surrogate pairs, so a column counted in characters would miss.
const TASK =
  "- [/] #task 🧪 Ship it [[agents/2026/one|🤖 one]][[agents/2026/two|🤖 two]] [fresh:: 2026-09-28] [keeps:: 1]";
const LINK_CH = TASK.indexOf("agents/2026/two");
const AGENT = {
  note: "agents/2026/two.md", name: "two", group: "failed", since: "2026-10-08T09:55:00Z",
};

// The due `[/]` task as an older ledger sends it, or in REVIEW.
function agentRow(inReview, extra = {}) {
  return row({
    line: 1,
    originalMarkdown: TASK,
    text: "🧪 Ship it",
    lane: "pending",
    interval: 1,
    fresh: "2026-09-28",
    tier: "pending",
    ...(inReview
      ? { tier: "in_review", tierLabel: "REVIEW", baseTier: "pending", agent: AGENT, linkCh: LINK_CH }
      : {}),
    ...extra,
  });
}

function pendingRows(lines = [2, 3]) {
  return lines.map((line, index) => row({
    line, tier: "pending", lane: "pending", interval: 1, fresh: "2026-10-06",
    tierRank: index + 1, tierTotal: 2,
    originalMarkdown: `- [/] #task Pending ${line} [fresh:: 2026-10-06]`,
    text: `Pending ${line}`,
  }));
}

const landed = (inReview, extra) => landOnRows([agentRow(inReview, extra), ...pendingRows()]);

for (const [key, press] of Object.entries(KEYS)) {
  test(`${key} answers a REVIEW row as it does in PENDING`, async () => {
    const results = [];
    for (const inReview of [false, true]) {
      const fixture = await landed(inReview);
      results.push(await outcome(fixture, await press(fixture)));
      assert.deepEqual(
        fixture.events.map((event) => event.tier),
        fixture.events.map(() => (inReview ? "in_review" : "pending")),
      );
      assert.equal(fixture.events.length, 1, "one journal event");
    }
    assert.ok(results[0].notices.length > 0, "the key did something");
    assert.deepEqual(results[1], results[0]);
    if (key.endsWith("Alt+F")) assert.match(results[1].content, /\[keeps:: 2\]/, "a counted keep");
    assert.equal(results[1].landing, key === "Alt+F" ? "walk.md:1" : "walk.md:2");
  });
}

test("Alt+N answers a REVIEW row away from the landing", async () => {
  const results = [];
  for (const inReview of [false, true]) {
    const fixture = await landed(inReview);
    fixture.plugin.reviewLanding = null;
    results.push(await outcome(fixture, await KEYS["Alt+N"](fixture)));
    assert.deepEqual(fixture.events.map((event) => event.tier), [inReview ? "in_review" : "pending"]);
  }
  assert.deepEqual(results[1], results[0]);
  assert.equal(results[1].landing, "walk.md:2");
});

test("a REVIEW row at its keep limit opens the same decay card", async () => {
  const cards = [];
  for (const inReview of [false, true]) {
    const fixture = await landed(inReview, { decide: true });
    fixture.plugin.openFreshnessDecayCard = (card) => {
      cards.push({ rung: card.rung, keeps: card.keeps, line: card.line });
      return true;
    };
    await KEYS["Alt+F"](fixture);
    assert.equal(fixture.editor.getLine(0), TASK);
  }
  assert.equal(cards.length, 2, "both open the card");
  assert.deepEqual(cards[1], cards[0]);
});

test("Alt+P previews the same roll on a REVIEW row", () => {
  const content = `${TASK} [priority:: high] [scheduled:: 2026-10-06]`;
  const [pending, review] = [false, true].map((inReview) => helpers.quickRollPreviewForLine({
    config: ROLL_CONFIG, content, line: 0,
    tier: helpers.reviewEntryAnswerTier(agentRow(inReview, { originalMarkdown: content })),
  }));
  assert.equal(review.ok, true);
  assert.deepEqual(review, pending);
});

test("REVIEW is a commitment group between PROJECTS and PENDING", () => {
  const { REVIEW_GROUP_TIER_ORDER: order } = helpers;
  assert.deepEqual(
    order.slice(order.indexOf("in_review") - 1, order.indexOf("in_review") + 2),
    ["projects", "in_review", "pending"],
  );
  assert.equal(helpers.reviewIsCommitmentTier("in_review"), true);
  assert.equal(helpers.reviewEntryMachineTier({ tier: "in_review" }), "in_review");
  assert.equal(helpers.reviewEntryAnswerTier(agentRow(true)), "pending");
  assert.equal(helpers.reviewEntryTierLabel({ tier: "in_review" }), "REVIEW");
  assert.equal(helpers.reviewEntryMachineTier({ tier: "review" }), "", "the agent walk's own group");
  assert.deepEqual(
    { ...helpers.reviewWalkRemaining([agentRow(true), ...pendingRows()], new Set()) },
    { commitments: 3, rotten: 0, post: 0, pre: 0 },
  );
  const boundary = (commitmentsLeft) => helpers.buildReviewBoundaryNotice({
    originTier: "in_review", destTier: "rotten", commitmentsLeft, rottenLeft: 2,
  });
  assert.equal(boundary(0), "Commitments done — 2 ROTTEN left");
  assert.equal(boundary(4), "ROTTEN next — 4 commitments still due");
});

test("[S and ]S stop at REVIEW, and go on from its place once it is empty", () => {
  const rows = ["projects", "in_review", "pending"].flatMap((tier, group) => [1, 2].map((tierRank) => row({
    line: group * 2 + tierRank, tier, tierRank, tierTotal: 2,
    originalMarkdown: `- [/] #task ${tier} ${tierRank}`,
    ...(tier === "in_review" ? { baseTier: "pending" } : {}),
  })));
  const [project, , review, reviewLast, pending] = rows;
  const jump = (from, direction) => helpers.planReviewGroupJump(rows, {
    direction, todayText: DATE, cursor: { path: "walk.md", line: from.line, text: from.originalMarkdown },
  }).entry;
  assert.equal(jump(project, 1), review);
  assert.equal(jump(pending, -1), review);
  for (const from of [review, reviewLast]) {
    assert.equal(jump(from, 1), pending);
    assert.equal(jump(from, -1), project);
  }
  const left = rows.filter((entry) => entry.tier !== "in_review");
  const gone = { todayText: DATE, originResolved: true, originTier: "in_review" };
  assert.equal(helpers.planReviewGroupJump(left, { ...gone, direction: 1 }).entry, pending);
  assert.equal(helpers.planReviewGroupJump(left, { ...gone, direction: -1 }).entry, project);
});

test("the last PRE chore lands on the first REVIEW row", async () => {
  const pre = row({
    line: 2, rank: 1, tier: "pre", lane: "ready", text: "Read Email",
    originalMarkdown: "- [ ] #task #gtd #pre Read Email  [repeat:: every day when done]",
  });
  const fixture = makePlugin({
    rows: [pre, agentRow(true, { rank: 2 }), ...pendingRows([3, 4])],
    activePath: "walk.md",
  });
  const { plugin, editor } = fixture;
  const { plugins } = plugin.app.plugins;
  Object.assign(plugins["bob-ledger-tools"].api.freshness, { version: 7, reviewEntryView: undefined });
  plugins["task-status-cycler"] = {
    api: {
      version: 2,
      completeTaskAtCursor: async (cm) => {
        const { line } = cm.getCursor();
        cm.replaceRange("x", { line, ch: 3 }, { line, ch: 4 });
        return { ok: true };
      },
    },
  };
  await land(fixture);
  assert.deepEqual(await plugin.api.claimReviewWalkCompletion(editor), { ok: true });
  assert.equal(plugin.reviewLanding.tier, "in_review");
  assert.deepEqual(editor.getCursor(), { line: 0, ch: LINK_CH });
  assert.match(notices.at(-1), /^✓ Done · Read Email · PRE done\nReview 1\/3 · REVIEW 1\/1 · two · failed/);
});

test("a REVIEW landing sits in the winning agent's link", async () => {
  const at = async (line, extra = {}, note = "walk.md") => {
    const fixture = makePlugin({
      rows: [agentRow(true, { path: note, key: `${note}:1`, ...extra })],
      activePath: "home.md",
      notes: { "home.md": "# Home", "walk.md": line },
    });
    if (note === "walk.md") await fixture.plugin.app.workspace.getLeaf().openFile({ path: note });
    await land(fixture);
    return fixture.editors.get(note).getCursor();
  };
  assert.deepEqual(await at(TASK), { line: 0, ch: LINK_CH });
  assert.deepEqual(await at(TASK, {}, "other.md"), { line: 0, ch: LINK_CH }, "in another note");
  assert.deepEqual(await at(TASK, { linkCh: 0 }), { line: 0, ch: 0 }, "the line's first agent");

  // The queue can lag an edit: the link is found again in the live line, and a
  // task that lost it is still due, so it still lands.
  const id = { originalMarkdown: `${TASK} ^ship`, blockId: "ship" };
  const reworded = id.originalMarkdown.replace("Ship it", "Ship it 🚀 today");
  assert.deepEqual(await at(reworded, id), { line: 0, ch: reworded.indexOf("agents/2026/two") });
  const alone = id.originalMarkdown.replace("[[agents/2026/one|🤖 one]]", "");
  assert.deepEqual(await at(`# Moved\n${alone}`, id), { line: 1, ch: 0 }, "now the first link");
  const lost = id.originalMarkdown.replace("[[agents/2026/two|🤖 two]]", "");
  assert.deepEqual(await at(lost, id), { line: 0, ch: 0 });
  assert.deepEqual(await at(TASK, { agent: null, linkCh: undefined }), { line: 0, ch: 0 }, "no agent named");
});

test("]s comes back to the winning link, and PENDING rows keep column 0", async () => {
  const fixture = await landed(true);
  const { plugin, editor } = fixture;
  assert.deepEqual(editor.getCursor(), { line: 0, ch: LINK_CH });
  editor.setCursor({ line: 2, ch: 4 });
  clearNotices();
  assert.equal(await plugin.jumpToDueTask(1), true);
  assert.match(notices.at(-1), /^Back to current review task\n/);
  assert.deepEqual(editor.getCursor(), { line: 0, ch: LINK_CH });
  assert.equal(await plugin.jumpToDueTask(1), true);
  assert.deepEqual(editor.getCursor(), { line: 1, ch: 0 });

  const older = await landed(false);
  assert.deepEqual(older.editor.getCursor(), { line: 0, ch: 0 }, "an older ledger's row");
  assert.equal(older.plugin.reviewLanding.tier, "pending");
});

test("landing notices name the agent, with or without Ledger Tools' row view", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const notice = (entry, options) =>
    helpers.buildReviewJumpNotice(entry, 1, 17, { todayText: DATE, ...options });
  const expected = `Review 1/17 · REVIEW 1/1 · two · failed · 2h 5m\n${HINT}`;
  const view = () => ({
    ok: true, tier: "in_review", label: "REVIEW", detail: "two · failed · 2h 5m", actionHint: HINT,
  });
  assert.equal(notice(agentRow(true), { reviewEntryView: view }), expected);
  assert.equal(notice(agentRow(true)), expected);
  assert.equal(notice(agentRow(true, { tierLabel: undefined })), expected, "no label either");
  assert.equal(
    notice(agentRow(true, { agent: null })),
    `Review 1/17 · REVIEW 1/1 · confirmed 10 days ago\n${HINT}`,
  );
  assert.equal(notice(agentRow(false)), `Review 1/17 · PENDING 1/1 · confirmed 10 days ago\n${HINT}`);
});

test("the fallback wording covers every group, age, and odd name", () => {
  const detail = (agent) => helpers.reviewAgentDetail({ agent: { ...AGENT, ...agent } }, NOW);
  assert.equal(detail({ group: "needs_you" }), "two · needs you · 2h 5m");
  assert.equal(detail({ group: "review" }), "two · to review · 2h 5m");
  assert.equal(detail({ group: "mystery" }), "two · 2h 5m");
  assert.equal(detail({ name: " two\n lines " }), "two lines · failed · 2h 5m");
  assert.equal(detail({ name: "" }), "");
  const age = (since) => detail({ since }).split(" · ")[2];
  for (const [since, words] of [
    ["2026-10-08T12:05:00Z", "<1m"], ["2026-10-08T12:05:01Z", undefined], ["2026-10-08T11:59:01Z", "<1m"],
    ["2026-10-08T11:59:00Z", "1m"], ["2026-10-08T11:00:00Z", "1h"], ["2026-10-07T12:00:01Z", "23h 59m"],
    ["2026-10-07T11:01:00Z", "1d"], ["2026-10-05T10:00:00+02:00", "3d 4h"], ["soon", undefined], [null, undefined],
  ]) {
    assert.equal(age(since), words, String(since));
  }
});

test("the selector's s is blue while REVIEW comes first", () => {
  const css = fs.readFileSync(path.join(__dirname, "../plugins/bob-navigation-hotkeys/styles.css"), "utf8");
  const hue = (tier) => new RegExp(`seg\\[data-attention-tier="${tier}"\\] \\{([^}]*)\\}`).exec(css)[1];
  assert.match(hue("in_review"), /var\(--color-blue, #086ddd\)/);
  assert.equal(hue("in_review"), hue("tickler"));
  assert.notEqual(hue("in_review"), hue("review"), "the agent walk's REVIEW stays green");
});
