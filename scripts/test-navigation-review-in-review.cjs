// REVIEW review rows in bob-navigation-hotkeys (`docs/freshness.md` §4 in
// bob-cli): the group only moves a due PENDING task whose agent waits on
// Bryan. A keep there only stamps: it never counts, asks, or logs. Every other
// answer key gives the same result as on the same row in PENDING, and the row's
// place, label, color, landing column, and journal group come from REVIEW.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const {
  notices, helpers, DATE, makePlugin, land, clearNotices, flushAll,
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

// Ledger Tools' own lane question. It reads any line as if it were `[/]`.
function answerInReview(plugin, inReview = true) {
  plugin.app.plugins.plugins["bob-ledger-tools"].api.isInReview = ({ originalMarkdown }) =>
    inReview && originalMarkdown.includes("[[agents/2026/two");
}

async function landed(inReview, extra, others = pendingRows()) {
  const fixture = await landOnRows([agentRow(inReview, extra), ...others]);
  answerInReview(fixture.plugin, inReview);
  // What a keep would ask, and the card it would open.
  fixture.prompts = [];
  fixture.cards = [];
  const { plugin } = fixture;
  const ask = plugin.requestFreshnessRefreshAnswers;
  plugin.requestFreshnessRefreshAnswers = function asked(options) {
    fixture.prompts.push(options);
    return ask.call(this, options);
  };
  plugin.openFreshnessDecayCard = (card) => {
    fixture.cards.push(card);
    return true;
  };
  return fixture;
}

const KEEPS = ["Alt+F", "Ctrl+Alt+F"];
const HELD = " · in review · not counted";
const stamped = (line) => line.replace(/\[fresh:: [^\]]*\]/, `[fresh:: ${DATE}]`);

for (const [key, press] of Object.entries(KEYS).filter(([name]) => !KEEPS.includes(name))) {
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
    assert.equal(results[1].landing, "walk.md:2");
  });
}

for (const key of KEEPS) {
  // A queue from before the return, or from an older ledger, still decides.
  for (const [name, extra, keeps] of [
    ["below its limit", {}, 1],
    ["at its limit", { originalMarkdown: TASK.replace("[keeps:: 1]", "[keeps:: 2]") }, 2],
    ["at its limit in an older queue", { originalMarkdown: TASK.replace("[keeps:: 1]", "[keeps:: 2]"), decide: true }, 2],
  ]) {
    test(`${key} only stamps a REVIEW row ${name}`, async () => {
      const fixture = await landed(true, extra);
      const before = fixture.editor.getLine(0);
      const result = await outcome(fixture, await KEYS[key](fixture));
      assert.equal(fixture.editor.getLine(0), stamped(before));
      assert.match(result.content, new RegExp(`^[^\\n]*\\[keeps:: ${keeps}\\]\\n- \\[/\\]`), "no log under the task");
      assert.deepEqual([fixture.prompts, fixture.cards], [[], []]);
      assert.equal(result.keepCalls.includes(true), false, "never counted, not even as a trial");
      assert.equal(result.notices.length, 1);
      assert.ok(result.notices[0].split("\n")[0].endsWith(HELD), result.notices[0]);
      assert.deepEqual(fixture.events.map((event) => event.tier), ["in_review"]);
      assert.equal(result.landing, key === "Alt+F" ? "walk.md:1" : "walk.md:2");
    });
  }
}

test("the same keys still count and ask on a PENDING row", async () => {
  for (const key of KEEPS) {
    const fixture = await landed(false);
    const result = await outcome(fixture, await KEYS[key](fixture));
    assert.match(result.content, /\[keeps:: 2\]\n\t- 🥀 \*\*ROTTEN LOG\*\*\n[^\n]*Waiting · kept 2× in WIP/);
    assert.equal(fixture.prompts.length, 1, key);
    assert.deepEqual(fixture.events.map((event) => event.tier), ["pending"]);
    const due = await landed(false, { decide: true });
    await KEYS[key](due);
    assert.equal(due.cards.length, 1, `${key} opens the card`);
    assert.equal(due.editor.getLine(0), TASK);
  }
});

test("a REVIEW row that walks in GMAIL only stamps too", async () => {
  const fixture = await landed(true, {
    tier: "gmail", tierLabel: "GMAIL", baseTier: "pending", agent: null, linkCh: null, decide: true,
  });
  const result = await outcome(fixture, await KEYS["Alt+F"](fixture));
  assert.equal(fixture.editor.getLine(0), stamped(TASK));
  assert.ok(result.notices[0].endsWith(HELD), result.notices[0]);
  assert.deepEqual([fixture.prompts, fixture.cards], [[], []]);
  assert.deepEqual(fixture.events.map((event) => event.tier), ["gmail"]);
});

test("a first stamp in REVIEW says that it did not count", async () => {
  const never = TASK.replace(/ \[fresh::.*$/, "");
  const fixture = await landed(true, { originalMarkdown: never, fresh: null });
  const result = await outcome(fixture, await KEYS["Alt+F"](fixture));
  assert.equal(fixture.editor.getLine(0), `${never} [fresh:: ${DATE}]`);
  assert.ok(result.notices[0].endsWith(HELD), result.notices[0]);
});

test("early, Today, and repeated keeps on a REVIEW task say what they always said", async () => {
  const early = " · early · not counted";
  const press = async (fixture) => (await outcome(fixture, await KEYS["Alt+F"](fixture))).notices[0];
  // Early: the row is not in the queue.
  const gone = await landed(true);
  gone.plugin.app.plugins.plugins["bob-ledger-tools"].api.freshness.queue = () => [];
  assert.ok((await press(gone)).endsWith(early));
  const today = await landed(true);
  today.plugin.app.plugins.plugins["bob-ledger-tools"].api.freshness.isToday = () => true;
  assert.ok((await press(today)).endsWith(early));
  const again = await landed(true, { originalMarkdown: stamped(TASK) });
  assert.doesNotMatch(await press(again), /not counted/);
});

test("a Next task with a waiting agent still counts, and still decides", async () => {
  const line = TASK.replace("[/]", "[*]");
  const next = { originalMarkdown: line, tier: "next", tierLabel: "NEXT", lane: "next", baseTier: "next", agent: null };
  const fixture = await landed(true, next);
  const result = await outcome(fixture, await KEYS["Alt+F"](fixture));
  assert.match(result.content, /\[keeps:: 2\]\n\t- 🥀 [^\n]*\n[^\n]*kept 2× in Next/);
  const due = await landed(true, { ...next, decide: true });
  await KEYS["Alt+F"](due);
  assert.equal(due.cards.length, 1);
});

test("without isInReview a REVIEW row counts and decides as before", async () => {
  const older = async (extra) => {
    const fixture = await landed(true, extra);
    delete fixture.plugin.app.plugins.plugins["bob-ledger-tools"].api.isInReview;
    await KEYS["Alt+F"](fixture);
    return fixture;
  };
  assert.match((await older()).editor.getValue(), /\[keeps:: 2\]\n\t- 🥀/);
  assert.equal((await older({ decide: true })).cards.length, 1);
});

// A REVIEW row and an ordinary one, both due in the queue, then one that counts.
function mixedRows() {
  const [limit, below] = pendingRows();
  return [
    agentRow(true, { decide: true }),
    { ...limit, originalMarkdown: `${limit.originalMarkdown} [keeps:: 2]`, decide: true },
    below,
  ];
}

test("a counted batch confirms the REVIEW row, and skips only the ordinary one at its limit", async () => {
  const [held, limit, below] = mixedRows();
  const fixture = await landed(true, held, [limit, below]);
  await fixture.plugin.refreshTaskFreshness(fixture.editor, {
    countExplicit: true, additionalTaskCount: 2,
    dateText: DATE, keepReason: "Waiting", stampText: "2026-10-08 09:00",
  });
  await flushAll(fixture.plugin);
  const lines = fixture.editor.getValue().split("\n");
  assert.equal(lines[0], stamped(TASK));
  assert.equal(lines[1], limit.originalMarkdown, "still due");
  assert.match(lines[2], /\[fresh:: 2026-10-08\] \[keeps:: 1\]$/);
  assert.match(lines.slice(3).join("\n"), /^\t- 🥀 \*\*ROTTEN LOG\*\*\n[^\n]*kept 1× in WIP$/);
  assert.equal(fixture.prompts.length, 1);
  assert.equal(fixture.prompts[0].keepTargets.length, 1, "asks about the one that counts");
  assert.equal(fixture.cards.length, 0);
  assert.match(notices.at(-1), /^Fresh ✓ 2 tasks .* · kept 1× .* · 1 needs a decision · in review · not counted$/);
});

test("Task Links confirm the REVIEW task, by the note it lives in", async () => {
  const rows = mixedRows().map((entry, index) => {
    const blockId = ["held", "limit", "below"][index];
    return { ...entry, blockId, originalMarkdown: `${entry.originalMarkdown} ^${blockId}` };
  });
  const fixture = makePlugin({
    rows,
    activePath: "home.md",
    notes: { "home.md": rows.map((entry) => `- [[walk#^${entry.blockId}]]`).join("\n") },
  });
  const { plugin, editors } = fixture;
  const { api } = plugin.app.plugins.plugins["bob-ledger-tools"];
  const donor = await landed(true);
  Object.assign(api.freshness, {
    version: 6,
    keepLine: (line, ...rest) => {
      const [, text, id] = /^(.*?)( \^\w+)?$/.exec(line);
      return donor.plugin.app.plugins.plugins["bob-ledger-tools"].api.freshness.keepLine(text, ...rest) + (id || "");
    },
  });
  const asked = [];
  api.isInReview = ({ originalMarkdown, path }) => {
    asked.push(path);
    return originalMarkdown.includes("[[agents/2026/two");
  };
  plugin.writeLinkPickerNoteChange = async (path, _file, _before, after) => { editors.get(path).content = after; };
  plugin.resolveLinkTargetFile = () => plugin.app.vault.getAbstractFileByPath("walk.md");
  clearNotices();
  for (const [countExplicit, additionalTaskCount] of [[false, 0], [true, 2]]) {
    editors.get("walk.md").content = rows.map((entry) => entry.originalMarkdown).join("\n");
    await plugin.refreshTaskFreshness(editors.get("home.md"), {
      countExplicit, additionalTaskCount,
      dateText: DATE, keepReason: "Waiting", stampText: "2026-10-08 09:00",
    });
    await flushAll(plugin);
    const lines = editors.get("walk.md").getValue().split("\n");
    assert.equal(lines[0], stamped(rows[0].originalMarkdown));
    assert.equal(lines[1], rows[1].originalMarkdown);
    assert.equal(lines[2].includes("[keeps:: 1]"), countExplicit);
    assert.ok(notices.at(-1).endsWith(`${countExplicit ? " · 1 needs a decision" : ""}${HELD}`), notices.at(-1));
  }
  assert.deepEqual([...new Set(asked)], ["walk.md"]);
});

test("an agent that returns while the card is open leaves the task alone", async () => {
  for (const action of ["step", "stay", "drop", "reword"]) {
    const fixture = await landed(false, { decide: true });
    const { plugin, editor, cards } = fixture;
    plugin.getFreshnessDateText = () => DATE;
    await KEYS["Alt+F"](fixture);
    assert.equal(cards.length, 1);
    const [card] = cards;
    assert.equal(plugin.revalidateFreshnessDecayCard(card).reason, null);
    answerInReview(plugin);
    clearNotices();
    assert.equal(await plugin.applyFreshnessDecayCardChoice(card, action, { reason: "Late" }), false);
    assert.equal(editor.getLine(0), TASK, action);
    assert.equal(cards.length, 1, "and no second card");
    assert.match(notices.join("\n"), /queue changed/i);
    assert.equal(plugin.revalidateFreshnessDecayCard(card).reason, "in-review");
  }
});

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

test("Alt+P previews the same roll on a REVIEW row", () => {
  const content = `${TASK} [priority:: high] [scheduled:: 2026-10-06]`;
  const [pending, review] = [false, true].map((inReview) => helpers.quickRollPreviewForLine({
    config: ROLL_CONFIG, content, line: 0,
    tier: helpers.reviewEntryAnswerTier(agentRow(inReview, { originalMarkdown: content })),
  }));
  assert.equal(review.ok, true);
  assert.deepEqual(review, pending);
});

test("REVIEW is a commitment group between PROJECTS and REF", () => {
  const { REVIEW_GROUP_TIER_ORDER: order } = helpers;
  assert.deepEqual(
    order.slice(order.indexOf("in_review") - 1, order.indexOf("in_review") + 2),
    ["projects", "in_review", "ref"],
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
