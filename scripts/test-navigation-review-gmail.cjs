// GMAIL review rows in bob-navigation-hotkeys (`docs/freshness.md` §4 in
// bob-cli): the group only moves a due email task in the walk. Every answer
// key gives the same result as on the same row outside GMAIL, and the row's
// place, label, and journal group come from GMAIL.
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  notices, helpers, DATE, makePlugin, clearNotices, land, flushAll,
} = require("./navigation-review-gestures-harness.cjs");

const NOW = Date.parse("2026-10-08T12:00:00Z");
const ROLL_CONFIG = helpers.validateBulletPropertyConfig({
  properties: [
    { name: "scheduled", values: "date" },
    {
      name: "priority",
      values: "priority",
      schedules: "scheduled",
      levels: [
        { label: "P1", value: "high", min_days: 2, max_days: 7 },
        { label: "P2", value: "medium", min_days: 8, max_days: 30 },
      ],
    },
  ],
});

// One due email task per group that GMAIL can take a row from.
const BASES = {
  new: {
    markdown: "- [ ] #task [[mail/lease|Lease]] renewal",
    row: { state: "new", bucket: "new", lane: "ready", fresh: null, daysOverdue: null },
    detail: "New · Ada",
  },
  pending: {
    markdown: "- [/] #task [[mail/lease|Lease]] renewal [fresh:: 2026-09-28] [keeps:: 1]",
    row: { lane: "pending", interval: 1, fresh: "2026-09-28" },
    reply: true,
    detail: "↩ Ada · 9d · in WIP",
    hint: "Still pending? Ctrl+Alt+F keep · Alt+N release · Ctrl+Shift+Enter today",
  },
  next: {
    markdown: "- [*] #task [[mail/lease|Lease]] renewal [fresh:: 2026-09-28] [keeps:: 1]",
    row: { lane: "next", interval: 1, fresh: "2026-09-28" },
    reply: true,
    detail: "↩ Ada · 9d · in NEXT",
    hint: "Still next? Ctrl+Alt+F keep · Alt+N release · Ctrl+Shift+Enter today",
  },
  tickler: {
    markdown:
      "- [ ] #task #awaiting_reply [[mail/lease|Lease]] renewal [fresh:: 2026-09-28] [keeps:: 1] [scheduled:: 2026-10-06]",
    row: {
      state: "resurfaced", bucket: "rotten", lane: "ready", fresh: "2026-09-28",
      dueOn: "2026-10-06", returnedBy: "scheduled",
    },
    detail: "Follow-up due · Ada",
  },
  rotten: {
    markdown: "- [ ] #task [[mail/lease|Lease]] renewal [fresh:: 2026-09-29] [keeps:: 1]",
    row: {
      state: "rotten", bucket: "rotten", lane: "ready", fresh: "2026-09-29",
      dueOn: "2026-10-06", daysOverdue: 2,
    },
    detail: "Stale 2d · Ada",
  },
};
const BASE_NAMES = Object.keys(BASES);

function row(overrides) {
  return {
    key: `walk.md:${overrides.line}`,
    path: "walk.md",
    state: null,
    bucket: null,
    fresh: null,
    dueOn: DATE,
    daysOverdue: 0,
    interval: 7,
    decide: false,
    tierRank: 1,
    tierTotal: 1,
    rank: overrides.line,
    tierLabel: overrides.tier.toUpperCase(),
    ...overrides,
  };
}

// The email task in its base group (`gmail: false`, as an older ledger sends
// it, without a base group) or in GMAIL.
function emailRow(base, gmail, extra = {}) {
  const spec = BASES[base];
  return row({
    line: 1,
    originalMarkdown: spec.markdown,
    text: "Lease renewal",
    ...spec.row,
    tier: gmail ? "gmail" : base,
    ...(gmail
      ? {
          baseTier: base,
          mail: {
            note: "mail/lease.md",
            who: "Ada",
            turnSince: "2026-09-29T12:00:00Z",
            reply: spec.reply === true,
          },
        }
      : {}),
    ...extra,
  });
}

function followingRows() {
  return [
    row({
      line: 2, tier: "rotten", lane: "ready", state: "rotten", fresh: "2026-09-29",
      daysOverdue: 2, tierTotal: 2,
      originalMarkdown: "- [ ] #task Water plants [fresh:: 2026-09-29]",
      text: "Water plants",
    }),
    row({
      line: 3, tier: "rotten", lane: "ready", state: "rotten", fresh: "2026-09-29",
      daysOverdue: 2, tierRank: 2, tierTotal: 2,
      originalMarkdown: "- [ ] #task Sweep porch [fresh:: 2026-09-29]",
      text: "Sweep porch",
    }),
  ];
}

// A walk landed on the email task, with the stats journal captured.
async function landed(base, gmail, extra) {
  const fixture = makePlugin({
    rows: [emailRow(base, gmail, extra), ...followingRows()],
    activePath: "walk.md",
  });
  const { plugin } = fixture;
  const api = plugin.app.plugins.plugins["bob-ledger-tools"].api;
  const keepCalls = [];
  const events = [];
  api.freshness = {
    ...api.freshness,
    version: 6,
    keepLine: (line, day, options) => {
      const counted = Boolean(options && options.counted);
      keepCalls.push(counted);
      const keeps = Number((/\[keeps:: (\d+)\]/.exec(line) || [])[1] || 0);
      const text = line.replace(/ \[(?:fresh|keeps):: [^\]]*\]/g, "");
      const next = counted ? keeps + 1 : keeps;
      return `${text} [fresh:: ${day}]${next ? ` [keeps:: ${next}]` : ""}`;
    },
  };
  api.stats = { version: 1, append: async (event) => { events.push(event); } };
  await land(fixture);
  return { ...fixture, events, keepCalls };
}

// Everything a key can change, apart from the journal's group name.
async function outcome(fixture, result) {
  await flushAll(fixture.plugin);
  const landing = fixture.plugin.reviewLanding;
  return {
    result,
    content: fixture.editor.getValue(),
    cursor: fixture.editor.getCursor().line,
    landing: landing && landing.key,
    keepCalls: fixture.keepCalls,
    notices: notices.slice(),
    journal: fixture.events.map((event) => `${event.outcome} ${event.key}`),
  };
}

const KEYS = {
  "Alt+F": ({ plugin, editor }) =>
    plugin.refreshTaskFreshness(editor, {
      dateText: DATE, keepReason: "Waiting", stampText: "2026-10-08 09:00",
    }),
  "Ctrl+Alt+F": ({ plugin, editor }) =>
    plugin.refreshTaskFreshness(editor, {
      advance: true, dateText: DATE, keepReason: "Waiting", stampText: "2026-10-08 09:00",
    }),
  "Alt+N": ({ plugin, editor }) =>
    plugin.toggleTaskLane(editor, { skipReleasePrompt: true }),
  // Task Status Cycler closes the task, then hands the walk back here.
  "Ctrl+Enter": ({ plugin, editor }) =>
    plugin.api.reviewWalk.continue(plugin.api.reviewWalk.capture(editor), {
      kind: "complete",
      notice: "Closed",
    }),
};

for (const [key, press] of Object.entries(KEYS)) {
  test(`${key} answers a GMAIL row as it does in each base group`, async () => {
    for (const base of BASE_NAMES) {
      const results = [];
      for (const gmail of [false, true]) {
        const fixture = await landed(base, gmail);
        results.push(await outcome(fixture, await press(fixture)));
        const group = gmail ? "gmail" : base;
        for (const event of fixture.events) {
          assert.equal(event.tier, group, `${base}: the journal names ${group}`);
        }
      }
      const [plain, moved] = results;
      assert.ok(plain.notices.length > 0, `${base}: the key did something`);
      // Leaving GMAIL or a lane for ROTTEN crosses the commitments line. A
      // ROTTEN email task is a commitment only while it walks in GMAIL.
      const boundary = "Commitments done — 2 ROTTEN left\n";
      if (base === "rotten") {
        moved.notices = moved.notices.map((text) => text.replace(boundary, ""));
      }
      assert.deepEqual(moved, plain, base);
      const counted = base !== "new";
      if (key.endsWith("Alt+F")) {
        assert.deepEqual(moved.keepCalls.slice(-1), [counted], `${base}: counted keep`);
        assert.match(moved.content, counted ? /\[keeps:: 2\]/ : /renewal \[fresh:: 2026-10-08\]/);
      }
      if (key !== "Alt+F") {
        assert.equal(moved.landing, "walk.md:2", `${base}: advanced once`);
      }
    }
  });
}

test("Alt+N answers a GMAIL row away from the landing", async () => {
  for (const base of BASE_NAMES) {
    const results = [];
    for (const gmail of [false, true]) {
      const fixture = await landed(base, gmail);
      fixture.plugin.reviewLanding = null;
      results.push(await outcome(fixture, await KEYS["Alt+N"](fixture)));
    }
    if (base === "rotten") {
      results[1].notices = results[1].notices.map((text) =>
        text.replace("Commitments done — 2 ROTTEN left\n", ""));
    }
    assert.deepEqual(results[1], results[0], base);
    assert.equal(results[1].landing, "walk.md:2", base);
  }
});

test("a GMAIL row at its keep limit opens the same decay card", async () => {
  for (const base of ["pending", "next", "tickler", "rotten"]) {
    const cards = [];
    for (const gmail of [false, true]) {
      const fixture = await landed(base, gmail, { decide: true });
      fixture.plugin.openFreshnessDecayCard = (card) => {
        cards.push({ rung: card.rung, keeps: card.keeps, line: card.line });
        return true;
      };
      await KEYS["Alt+F"](fixture);
      assert.equal(fixture.editor.getValue().split("\n")[0], BASES[base].markdown, base);
    }
    assert.equal(cards.length, 2, `${base}: both open the card`);
    assert.deepEqual(cards[1], cards[0], base);
  }
});

test("Alt+P previews the same roll on a GMAIL row", async () => {
  const priority = " [priority:: high] [scheduled:: 2026-10-06]";
  for (const base of BASE_NAMES) {
    const lines = [];
    for (const gmail of [false, true]) {
      const markdown = `${BASES[base].markdown.replace(/ \[scheduled::[^\]]*\]/, "")}${priority}`;
      const { plugin } = await landed(base, gmail, { originalMarkdown: markdown });
      const entry = plugin.readFreshnessQueue(
        plugin.app.plugins.plugins["bob-ledger-tools"].api.freshness,
      )[0];
      const preview = helpers.quickRollPreviewForLine({
        config: ROLL_CONFIG,
        content: markdown,
        line: 0,
        tier: helpers.reviewEntryAnswerTier(entry),
      });
      assert.equal(preview.ok, true, `${base}: a prioritized row previews`);
      lines.push(preview.line);
    }
    assert.equal(lines[1], lines[0], base);
  }
});

test("the answer group is the base group, else the walk group", () => {
  const { reviewEntryAnswerTier: answer, reviewEntryMachineTier: walk } = helpers;
  for (const base of BASE_NAMES) {
    assert.equal(answer(emailRow(base, true)), base);
    assert.equal(walk(emailRow(base, true)), "gmail");
    assert.equal(answer(emailRow(base, false)), base, "an older ledger's row");
  }
  for (const tier of ["pre", "projects", "recurring", "post"]) {
    assert.equal(answer({ tier, baseTier: tier }), tier);
  }
  assert.equal(answer({ tier: "gmail", baseTier: " Next " }), "next");
  assert.equal(answer({ tier: "gmail" }), "gmail");
  assert.equal(answer({ tier: "gmail", baseTier: "mystery" }), "gmail");
  assert.equal(answer({ state: "resurfaced" }), "tickler", "a v3 row");
  assert.equal(answer(null), "");
});

test("GMAIL is a commitment group between PRE and NEW", () => {
  const { REVIEW_GROUP_TIER_ORDER: order } = helpers;
  assert.deepEqual(order.slice(0, 3), ["pre", "gmail", "new"]);
  assert.equal(helpers.reviewIsCommitmentTier("gmail"), true);
  assert.equal(helpers.reviewEntryTierLabel({ tier: "gmail" }), "GMAIL");

  const rows = [emailRow("rotten", true), ...followingRows()];
  assert.deepEqual(
    { ...helpers.reviewWalkRemaining(rows, new Set()) },
    { commitments: 1, rotten: 2, post: 0, pre: 0 },
  );
  assert.equal(
    helpers.buildReviewBoundaryNotice({
      originTier: "gmail", destTier: "rotten", commitmentsLeft: 0, rottenLeft: 2,
    }),
    "Commitments done — 2 ROTTEN left",
  );
});

test("[S and ]S stop at GMAIL, whatever its rows' base groups", () => {
  const groups = ["pre", "gmail", "new", "rotten"];
  const rows = groups.flatMap((tier, group) => [1, 2].map((tierRank) => row({
    line: group * 2 + tierRank, tier, tierRank, tierTotal: 2, lane: "ready",
    originalMarkdown: `- [ ] #task ${tier} ${tierRank}`,
    ...(tier === "gmail" ? { baseTier: tierRank === 1 ? "rotten" : "new" } : {}),
  })));
  const jump = (from, direction) => helpers.planReviewGroupJump(rows, {
    direction,
    todayText: DATE,
    cursor: { path: "walk.md", line: from.line, text: from.originalMarkdown },
  }).entry.originalMarkdown;
  const [pre, , gmail, gmailLast, fresh] = rows;
  assert.equal(jump(pre, 1), "- [ ] #task gmail 1");
  assert.equal(jump(fresh, -1), "- [ ] #task gmail 1");
  for (const from of [gmail, gmailLast]) {
    assert.equal(jump(from, 1), "- [ ] #task new 1");
    assert.equal(jump(from, -1), "- [ ] #task pre 1");
  }
  // The last GMAIL row was answered: the walk goes on from GMAIL's place.
  const left = rows.filter((entry) => entry.tier !== "gmail");
  const gone = { direction: 1, todayText: DATE, originResolved: true, originTier: "gmail" };
  assert.equal(helpers.planReviewGroupJump(left, gone).entry.tier, "new");
  assert.equal(helpers.planReviewGroupJump(left, { ...gone, direction: -1 }).entry.tier, "pre");
});

test("landing notices use Ledger Tools' row view", () => {
  const entry = emailRow("next", true);
  const notice = helpers.buildReviewJumpNotice(entry, 1, 17, {
    todayText: DATE,
    reviewEntryView: () => ({
      ok: true, tier: "gmail", label: "GMAIL", detail: "↩ Ada · 9d · in NEXT",
      actionHint: BASES.next.hint,
    }),
  });
  assert.equal(notice, `Review 1/17 · GMAIL 1/1 · ↩ Ada · 9d · in NEXT\n${BASES.next.hint}`);
});

test("without a row view, landing notices give the same words", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  for (const [base, spec] of Object.entries(BASES)) {
    assert.equal(
      helpers.buildReviewJumpNotice(emailRow(base, true), 1, 17, { todayText: DATE }),
      [`Review 1/17 · GMAIL 1/1 · ${spec.detail}`, spec.hint].filter(Boolean).join("\n"),
      base,
    );
  }
});

test("the fallback wording covers every reason, with and without a sender", () => {
  const detail = (base, mail, extra = {}) => {
    const entry = emailRow(base, true, extra);
    return helpers.reviewMailDetail(
      { ...entry, mail: { ...entry.mail, ...mail } }, DATE, NOW,
    );
  };
  const plain = { originalMarkdown: "- [ ] #task Lease renewal" };
  assert.equal(detail("new", { who: null }), "New");
  assert.equal(detail("new", { who: "Ada :: Lee\nBcc: x" }), "New · Ada : Lee");
  assert.equal(detail("tickler", {}, plain), "Returned 2d ago · Ada");
  assert.equal(detail("tickler", {}, { ...plain, dueOn: DATE }), "Returned today · Ada");
  // An unblocked hold is a return, not a follow-up date that came.
  assert.equal(
    detail("tickler", {}, { returnedBy: "unblocked", dueOn: DATE }),
    "Returned today · Ada",
  );
  assert.equal(detail("rotten", {}, { daysOverdue: 0 }), "Stale · Ada");
  assert.equal(detail("rotten", { reply: true }), "↩ Ada · 9d");
  assert.equal(detail("next", { who: null }), "↩ 9d · in NEXT");
  assert.equal(detail("next", { turnSince: null }), "↩ Ada · in NEXT");
  assert.equal(detail("next", { who: null, turnSince: "soon" }), "↩ · in NEXT");
  const age = (turnSince) => detail("rotten", { reply: true, turnSince });
  assert.equal(age("2026-10-08T12:00:20Z"), "↩ Ada · now");
  assert.equal(age("2026-10-08 11:55:00Z"), "↩ Ada · 5m");
  assert.equal(age("2026-10-08T10:00:00Z"), "↩ Ada · 2h");
  assert.equal(helpers.reviewMailDetail({ tier: "gmail", baseTier: "new" }, DATE, NOW), "New");
});
