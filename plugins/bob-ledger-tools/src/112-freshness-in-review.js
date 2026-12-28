// --- Task freshness: REVIEW review group -----------------------------------
// Owned by bob-cli `docs/freshness.md` §4; twin of `freshness/in_review.rs`.
// A due PENDING row whose agent waits on Bryan walks in REVIEW, between
// PROJECTS and PENDING. The group only regroups: the REVIEW lane (`180c`) says
// which agent waits, and the row's answers stay PENDING's. The machine name is
// `in_review`, because `review` is already a group of the agent walk. No vault,
// no DOM.

const FRESHNESS_REVIEW_WORDS = Object.freeze({
  needs_you: "needs you",
  failed: "failed",
  review: "to review",
});

// The evaluation of one row with REVIEW applied. `waitingOf(row)` answers
// `{ agent, linkCh }`, with a null agent when nobody waits. A row whose lookup
// fails stays in PENDING and keeps its own evaluation object.
function freshnessApplyReviewOverlay(row, evaluated, waitingOf) {
  if (!row || !evaluated || evaluated.tier !== "pending") return evaluated;
  try {
    const { agent, linkCh } = waitingOf(row);
    if (!agent) return evaluated;
    return { ...evaluated, tier: "in_review", baseTier: "pending", agent, linkCh };
  } catch (error) {
    return evaluated;
  }
}

// The overlay over a whole snapshot, after GMAIL's. Returns `evaluated` itself
// when no row moves, and never writes to it: the per-note cache owns those
// objects.
function freshnessApplyReviewOverlays(rows, evaluated, waitingOf) {
  let moved = null;
  rows.forEach((row, index) => {
    const base = evaluated[index];
    const next = freshnessApplyReviewOverlay(row, base, waitingOf);
    if (next === base) return;
    moved = moved || evaluated.slice();
    moved[index] = next;
  });
  return moved || evaluated;
}

function freshnessReviewUrgency(agent) {
  return AGENT_WALK_GROUPS.findIndex((group) => group.key === agent.group);
}

// Order inside REVIEW, the same as `]a`: most urgent group, then the newest
// return, with an unknown time last.
function freshnessCompareReview(left, right) {
  return (
    freshnessReviewUrgency(left.agent) - freshnessReviewUrgency(right.agent) ||
    agentsDashStateSinceMs({ stateSince: right.agent.since }) -
      agentsDashStateSinceMs({ stateSince: left.agent.since }) ||
    freshnessComparePathLine(left, right)
  );
}

// Who waits, why, and for how long: `bob-cli-16i · failed · 2h`. The age is
// left out when the time is unusable.
function freshnessReviewDetail(entry, now) {
  const agent = entry.agent || {};
  return freshnessFooterJoin([
    agent.name,
    FRESHNESS_REVIEW_WORDS[agent.group],
    agentChipElapsed(agent.since, now instanceof Date ? now : new Date()),
  ]);
}

function freshnessSameReviewAgent(left, right) {
  if (!left || !right) return !left && !right;
  return ["note", "name", "group", "since"].every((field) => left[field] === right[field]);
}

// Whether an agent change moved, reordered or reworded a row of this memo. Only
// PENDING and REVIEW rows can, and REF rows out of PENDING, so a return seen
// from any other task, or typing in an unrelated note, rebuilds nothing. A
// GMAIL row out of PENDING stays in GMAIL whatever its agent does.
function freshnessReviewAgentsMoved(memo, waitingOf) {
  const evaluated = memo.evaluatedFullByIndex;
  return memo.rows.some((row, index) => {
    const { tier, baseTier, agent } = evaluated[index] || {};
    const canMove = tier === "pending" || tier === "in_review" || (tier === "ref" && baseTier === "pending");
    if (!canMove) return false;
    return !freshnessSameReviewAgent(agent, waitingOf(row).agent);
  });
}
