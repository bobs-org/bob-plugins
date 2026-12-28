// REF review rows in bob-navigation-hotkeys (`docs/freshness.md` §4 in
// bob-cli): the group only moves a due reading task out of its base group.
// Every answer key gives the same result as on the same row in that group. A
// Done answer also passes over reports that are about to close (§6).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const {
  notices, helpers, DATE, makePlugin, land, clearNotices, flushAll,
} = require("./navigation-review-gestures-harness.cjs");
const { KEYS, ROLL_CONFIG, landOnRows, outcome, row } = require("./navigation-review-regroup-harness.cjs");

const BASES = {
  new: { mark: " ", fresh: null, interval: 7, lane: "ready", state: "new" },
  pending: { mark: "/", fresh: "2026-10-07", interval: 1, lane: "pending" },
  next: { mark: "*", fresh: "2026-10-06", interval: 1, lane: "next" },
  tickler: { mark: " ", fresh: "2026-09-20", interval: 7, lane: "ready", dueOn: "2026-10-02", returnedBy: "scheduled" },
  rotten: { mark: " ", fresh: "2026-09-29", interval: 7, lane: "ready", daysOverdue: 2 },
};
const LANDING_WORDS = {
  new: "new",
  pending: "in WIP · confirmed yesterday",
  next: "in NEXT · confirmed 2 days ago",
  tickler: "back since Oct 2",
  rotten: "rotten 2d · every 7d",
};

// One due reading task as an older ledger sends it, or in REF.
function reading(base, inRef, extra = {}) {
  const { mark, ...fields } = BASES[base];
  const dates = fields.fresh ? ` [fresh:: ${fields.fresh}] [keeps:: 1]` : "";
  const scheduled = base === "tickler" ? " [scheduled:: 2026-10-02]" : "";
  return row({
    line: 1,
    text: "Read it",
    originalMarkdown: `- [${mark}] #task #ref [[ref/a|Read it]]${dates}${scheduled} ^ref-a`,
    tier: base,
    ...fields,
    ...(inRef ? { tier: "ref", tierLabel: "REF", baseTier: base } : {}),
    ...extra,
  });
}

function plain(line, tier = "rotten", extra = {}) {
  return row({
    line, tier, lane: "ready", fresh: "2026-09-20", text: `Work ${line}`,
    originalMarkdown: `- [ ] #task Work ${line} [fresh:: 2026-09-20] ^work-${line}`,
    ...extra,
  });
}

// REF rows are commitments, so leaving the last one for ROTTEN says so. A row
// that was ROTTEN itself had no boundary to cross.
const BOUNDARY = "Commitments done — 2 ROTTEN left\n";
function sameAnswer([before, after], base) {
  if (base === "rotten" && after.landing === "walk.md:2") {
    assert.ok(after.notices[0].includes(BOUNDARY), after.notices[0]);
    after = { ...after, notices: after.notices.map((notice) => notice.replace(BOUNDARY, "")) };
  }
  assert.deepEqual(after, before);
}

const landed = (base, inRef, extra) => landOnRows([reading(base, inRef, extra), plain(2), plain(3)]);

for (const base of Object.keys(BASES)) {
  for (const [key, press] of Object.entries(KEYS)) {
    test(`${key} answers a REF row as it does in ${base}`, async () => {
      const results = [];
      for (const inRef of [false, true]) {
        const fixture = await landed(base, inRef);
        assert.deepEqual(fixture.editor.getCursor(), { line: 0, ch: 0 }, "an ordinary landing column");
        results.push(await outcome(fixture, await press(fixture)));
        // Only `pending` and `next` answers enter bob's keep_rate; every group counts as reviewed.
        assert.deepEqual(fixture.events.map((event) => event.tier), fixture.events.map(() => (inRef ? "ref" : base)));
      }
      assert.ok(results[0].notices.length > 0, "the key did something");
      sameAnswer(results, base);
      if (key.startsWith("Ctrl")) {
        assert.equal(results[1].journal.length, 1, "one journal event");
        assert.equal(results[1].landing, "walk.md:2", "one advance");
      }
    });
  }

  test(`Alt+N away from the landing answers a REF row as it does in ${base}`, async () => {
    const results = [];
    for (const inRef of [false, true]) {
      const fixture = await landed(base, inRef);
      fixture.plugin.reviewLanding = null;
      results.push(await outcome(fixture, await KEYS["Alt+N"](fixture)));
    }
    sameAnswer(results, base);
    assert.equal(results[1].landing, "walk.md:2");
  });

  test(`Alt+P previews the same roll on a REF row from ${base}`, () => {
    const content = `${reading(base).originalMarkdown.replace(" ^ref-a", "")} [priority:: high]${
      base === "tickler" ? "" : " [scheduled:: 2026-10-06]"} ^ref-a`;
    const [before, after] = [false, true].map((inRef) => helpers.quickRollPreviewForLine({
      config: ROLL_CONFIG, content, line: 0, tier: helpers.reviewEntryAnswerTier(reading(base, inRef)),
    }));
    assert.equal(after.ok, true);
    assert.deepEqual(after, before);
  });
}

test("REF is a commitment group between REVIEW and PENDING", () => {
  const { REVIEW_GROUP_TIER_ORDER: order } = helpers;
  assert.deepEqual(
    order.slice(order.indexOf("ref") - 1, order.indexOf("ref") + 2),
    ["in_review", "ref", "pending"],
  );
  assert.equal(helpers.reviewIsCommitmentTier("ref"), true);
  assert.equal(helpers.reviewEntryMachineTier({ tier: "ref" }), "ref");
  assert.equal(helpers.reviewEntryTierLabel({ tier: "ref" }), "REF");
  assert.equal(helpers.reviewEntryMachineTier({ tier: "references" }), "", "the retired group stays retired");
  for (const base of Object.keys(BASES)) {
    assert.equal(helpers.reviewEntryAnswerTier(reading(base, true)), base);
  }
  assert.deepEqual(
    { ...helpers.reviewWalkRemaining([reading("rotten", true), plain(2)], new Set()) },
    { commitments: 1, rotten: 1, post: 0, pre: 0 },
  );
});

test("[S and ]S stop at REF, and go on from its place once it is empty", () => {
  const rows = ["in_review", "ref", "pending"].flatMap((tier, group) => [1, 2].map((tierRank) => row({
    line: group * 2 + tierRank, tier, tierRank, tierTotal: 2,
    originalMarkdown: `- [/] #task ${tier} ${tierRank}`,
  })));
  const [review, , ref, refLast, pending] = rows;
  const jump = (from, direction) => helpers.planReviewGroupJump(rows, {
    direction, todayText: DATE, cursor: { path: "walk.md", line: from.line, text: from.originalMarkdown },
  }).entry;
  assert.equal(jump(review, 1), ref);
  assert.equal(jump(pending, -1), ref);
  assert.equal(jump(refLast, 1), pending);
  assert.equal(jump(refLast, -1), review);
  const left = rows.filter((entry) => entry.tier !== "ref");
  const gone = { todayText: DATE, originResolved: true, originTier: "ref" };
  assert.equal(helpers.planReviewGroupJump(left, { ...gone, direction: 1 }).entry, pending);
  assert.equal(helpers.planReviewGroupJump(left, { ...gone, direction: -1 }).entry, review);
});

test("the last PRE chore lands on the first REF row", async () => {
  const pre = row({
    line: 2, rank: 1, tier: "pre", lane: "ready", text: "Read Email",
    originalMarkdown: "- [ ] #task #gtd #pre Read Email  [repeat:: every day when done]",
  });
  const fixture = makePlugin({ rows: [pre, reading("new", true, { rank: 2 }), plain(3)], activePath: "walk.md" });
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
  assert.equal(plugin.reviewLanding.tier, "ref");
  assert.deepEqual(editor.getCursor(), { line: 0, ch: 0 });
  assert.match(notices.at(-1), /^✓ Done · Read Email · PRE done\nReview 1\/2 · REF 1\/1 · new$/);
});

test("landing notices say why a REF row is due, with or without Ledger Tools' row view", () => {
  for (const [base, words] of Object.entries(LANDING_WORDS)) {
    const notice = (entry, options) =>
      helpers.buildReviewJumpNotice(entry, 1, 17, { todayText: DATE, ...options });
    const [head, hint] = notice(reading(base, true)).split("\n");
    assert.equal(head, `Review 1/17 · REF 1/1 · ${words}`);
    assert.equal(hint, notice(reading(base, false)).split("\n")[1], "its base group's keys");
    const view = () => ({ ok: true, tier: "ref", label: "REF", detail: words, actionHint: "" });
    assert.equal(notice(reading(base, true), { reviewEntryView: view }), head);
  }
  assert.match(
    helpers.buildReviewJumpNotice(reading("next", true, { fresh: null }), 1, 1, { todayText: DATE }),
    /REF 1\/1 · in NEXT · never confirmed\n/,
  );
  assert.equal(
    helpers.buildReviewJumpNotice(reading("new", true, { baseTier: undefined }), 1, 1, { todayText: DATE }),
    "Review 1/1 · REF 1/1",
  );
});

test("the selector's s is PRE's cyan while REF comes first", () => {
  const css = fs.readFileSync(path.join(__dirname, "../plugins/bob-navigation-hotkeys/styles.css"), "utf8");
  const hue = (tier) => new RegExp(`seg\\[data-attention-tier="${tier}"\\] \\{([^}]*)\\}`).exec(css)[1];
  assert.match(hue("ref"), /var\(--color-cyan, #00bfbc\)/);
  assert.equal(hue("ref"), hue("pre"));
});

// --- Passing over reports that are about to close ------------------------------

const work = (line = 1) => plain(line, "in_review", {
  baseTier: "pending", lane: "pending",
  originalMarkdown: `- [/] #task Work ${line} [fresh:: 2026-10-06] ^work-${line}`,
});
const report = (line) => reading("new", true, {
  line, text: `Report ${line}`, originalMarkdown: `- [ ] #task #ref Report ${line} ^ref-${line}`,
});
const ref = (line) => ({ path: "walk.md", blockId: `ref-${line}` });

// The walk stands on the first row; Ledger Tools expects `closing` to close.
async function standing(rows, closing, { endpoint } = {}) {
  const fixture = makePlugin({ rows: rows.map((entry, index) => ({ ...entry, rank: index + 1 })), activePath: "walk.md" });
  const { api } = fixture.plugin.app.plugins.plugins["bob-ledger-tools"];
  const events = [];
  const asked = [];
  api.stats = { version: 1, append: async (event) => { events.push(event); } };
  if (closing) {
    api.closeAfter = {
      version: 1,
      closing: (tasks) => { asked.push(tasks); return typeof closing === "function" ? closing() : closing; },
    };
  }
  await land(fixture, endpoint);
  const queue = (keep) => fixture.queueState.splice(0, Infinity, ...fixture.queueState.filter(keep));
  const answer = async (result = { kind: "complete", notice: "Closed" }) => {
    const walk = fixture.plugin.api.reviewWalk;
    const settled = await walk.continue(walk.capture(fixture.editor), result);
    await flushAll(fixture.plugin);
    fixture.plugin.advanceReviewClock(5000);
    return settled;
  };
  return { ...fixture, events, asked, queue, answer, at: () => fixture.plugin.reviewLanding?.key };
}
const ADVANCED = { ok: true, advanced: true, stopped: false };

test("the last REVIEW close passes over two linked reports for one landing", async () => {
  const rows = [work(), report(2), report(3), report(4), plain(5)];
  const walk = await standing(rows, [ref(2), ref(3)]);
  assert.deepEqual(await walk.answer(), ADVANCED);
  assert.deepEqual(walk.asked, [[{ path: "walk.md", blockId: "work-1" }]], "asked once, by the finished row");
  assert.equal(walk.at(), "walk.md:4");
  assert.equal(notices.length, 1);
  assert.match(notices[0], /^Closed\nReview 3\/4 · REF /, "the passed reports still count");
  assert.deepEqual(walk.events.map(({ key, tier }) => [key, tier]), [["walk.md:1", "in_review"]]);
  assert.deepEqual([...walk.plugin.reviewAnsweredKeys.keys], ["walk.md:1"]);

  // Bob held them, or the command failed: `[s` reaches each one.
  walk.queue((entry) => entry.line !== 1);
  for (const line of [3, 2]) {
    assert.equal(await walk.plugin.jumpToDueTask(-1), true);
    assert.equal(walk.at(), `walk.md:${line}`);
  }
});

test("]s wraps back to a report Bob held and skips one it closed", async () => {
  const walk = await standing([work(), report(2), report(3), plain(4)], [ref(2), ref(3)]);
  await walk.answer();
  assert.equal(walk.at(), "walk.md:4");
  walk.queue((entry) => ![1, 2].includes(entry.line));
  assert.equal(await walk.plugin.jumpToDueTask(1), true);
  assert.equal(walk.at(), "walk.md:3");
  assert.match(notices.at(-1), /wrapped around/);
});

test("with only a report left, the walk lands on it", async () => {
  const walk = await standing([work(), report(2)], [ref(2)]);
  assert.deepEqual(await walk.answer(), ADVANCED);
  assert.equal(walk.at(), "walk.md:2");
  assert.match(notices[0], /Review 1\/1 · REF /);
});

test("a hint can lead into ROTTEN but never onto a checklist", async () => {
  const rotten = await standing([work(), report(2), plain(3)], [ref(2)]);
  assert.deepEqual(await rotten.answer(), ADVANCED);
  assert.equal(rotten.at(), "walk.md:3");
  assert.match(notices[0], /^Closed\nROTTEN next — 1 commitments still due\nReview 2\/2 · ROTTEN /);

  const post = plain(3, "post", { originalMarkdown: "- [ ] #task #gtd #post Close  [repeat:: every day when done]" });
  const closing = await standing([work(), report(2), post], [ref(2)]);
  assert.deepEqual(await closing.answer(), ADVANCED);
  assert.equal(closing.at(), "walk.md:2", "the ordinary landing");
});

test("a skipped earlier row is another place to land", async () => {
  const rows = [plain(1, "new"), work(2), report(3)];
  const walk = await standing(rows, [ref(3)]);
  assert.equal(await walk.plugin.jumpToDueTask(1), true);
  clearNotices();
  assert.deepEqual(await walk.answer(), ADVANCED);
  assert.equal(walk.at(), "walk.md:1");
  assert.match(notices[0], /Review 1\/2 · .*wrapped around/);
});

test("a stale landing plans again with the hints", async () => {
  const walk = await standing([work(), report(2), plain(3), plain(4)], [ref(2)]);
  const { plugin } = walk;
  const landOn = plugin.landOnReviewQueueEntry;
  const tried = [];
  plugin.landOnReviewQueueEntry = function (entry, options) {
    tried.push(entry.line);
    if (tried.length > 1) return landOn.call(this, entry, options);
    walk.queue((candidate) => candidate.line !== 3);
    return { ok: false, stale: true };
  };
  assert.deepEqual(await walk.answer(), ADVANCED);
  assert.deepEqual(tried, [3, 4]);
});

test("no hint, or no likely match, lands as before", async () => {
  const rows = [work(), report(2), plain(3)];
  const cases = {
    "an older Ledger Tools": null,
    "a plain link": [],
    "a failing hint": () => { throw new Error("index"); },
    "another row's report": [ref(9)],
    "a waiting task outside REF": [{ path: "walk.md", blockId: "work-3" }],
  };
  for (const [name, closing] of Object.entries(cases)) {
    const walk = await standing(rows, closing);
    assert.deepEqual(await walk.answer(), ADVANCED, name);
    assert.equal(walk.at(), "walk.md:2", name);
  }
  // Two rows that share the ID are no match.
  const twins = [work(), report(2), { ...report(3), originalMarkdown: report(2).originalMarkdown }];
  const { plugin } = await standing(twins, [ref(2)]);
  assert.equal(plugin.reviewClosingKeys(twins, ref(1)).size, 0);
});

test("only a Done answer into REF asks for hints", async () => {
  const day = "[fresh:: 2026-10-08]";
  const done = await standing([work(), report(2), plain(3)], [ref(2)]);
  const [before] = done.editor.getValue().split("\n");
  await done.answer({ kind: "card", beforeLine: before, afterLine: before.replace("[/]", "[x]") });
  assert.equal(done.at(), "walk.md:3", "a Task Card Done passes over too");

  for (const [name, afterLine] of [
    ["cancel", before.replace("[/]", "[-]")],
    ["stamp", before.replace("[fresh:: 2026-10-06]", day)],
  ]) {
    const walk = await standing([work(), report(2), plain(3)], [ref(2)]);
    assert.deepEqual(await walk.answer({ kind: "card", beforeLine: before, afterLine }), ADVANCED, name);
    assert.deepEqual([walk.at(), walk.asked], ["walk.md:2", []], name);
  }
  const manual = await standing([work(), report(2), plain(3)], [ref(2)]);
  assert.equal(await manual.plugin.jumpToDueTask(1), true);
  assert.deepEqual([manual.at(), manual.asked], ["walk.md:2", []], "]s");

  const pinned = await standing([work(), report(2), plain(3)], [ref(2)]);
  await pinned.answer({ kind: "complete", notice: "Closed", follow: { path: "walk.md", blockId: "work-3" } });
  assert.deepEqual(pinned.asked, [], "a pinned jump");

  const unnamed = { ...work(), originalMarkdown: "- [/] #task Work 1" };
  for (const other of [[work(), plain(2)], [unnamed, report(2), plain(3)]]) {
    const walk = await standing(other, [ref(2)]);
    await walk.answer();
    assert.deepEqual([walk.at(), walk.asked], ["walk.md:2", []]);
  }
});
