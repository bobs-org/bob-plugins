// --- Task freshness: REVIEW review group -----------------------------------
// Owned by bob-cli `docs/freshness.md` §4; twin of `freshness/in_review.rs`.
// A due PENDING row whose agent waits on Bryan walks in REVIEW, between
// PROJECTS and PENDING. The group only regroups: the REVIEW lane (`180c`) says
// which agent waits, and the row's answers stay PENDING's, except that a task
// in REVIEW is not stalled and so never decides. The machine name is
// `in_review`, because `review` is already a group of the agent walk. No vault,
// no DOM.

const FRESHNESS_REVIEW_WORDS = Object.freeze({
  needs_you: "needs you",
  failed: "failed",
  review: "to review",
});

// The agent that waits on a row, as `{ agent, linkCh }`, or null when nobody
// waits or the lookup fails. The queue and the freshness marks both ask here.
function freshnessWaitingFor(row, waitingOf) {
  try {
    const waiting = typeof waitingOf === "function" ? waitingOf(row) : null;
    return waiting && waiting.agent ? waiting : null;
  } catch (error) {
    return null;
  }
}

// A GMAIL row out of PENDING. The walk group is not the lane: a newer reply
// keeps the row in GMAIL, but its agent can still hold its decay question.
function freshnessIsGmailFromPending(evaluated) {
  return evaluated.tier === "gmail" && evaluated.baseTier === "pending";
}

// The evaluation of one row with REVIEW applied. `waitingOf(row)` answers
// `{ agent, linkCh }`, with a null agent when nobody waits. A waiting agent
// clears `decide`, and `decideHeld` remembers that it did. A row with nothing
// to change, or whose lookup fails, keeps its own evaluation object.
function freshnessApplyReviewOverlay(row, evaluated, waitingOf) {
  if (!row || !evaluated) return evaluated;
  const pending = evaluated.tier === "pending";
  if (!pending && !(evaluated.decide && freshnessIsGmailFromPending(evaluated))) return evaluated;
  const waiting = freshnessWaitingFor(row, waitingOf);
  if (!waiting) return evaluated;
  const held = evaluated.decide ? { ...evaluated, decide: false, decideHeld: true } : evaluated;
  if (!pending) return held;
  const { agent, linkCh } = waiting;
  return { ...held, tier: "in_review", baseTier: "pending", agent, linkCh };
}

// Whether a mark's row is in REVIEW: a `[/]` line whose agent waits. Such a
// mark keeps its tier and its dots, but never decides or says when Bob asks.
function freshnessMarkInReview(row, status, waitingOf) {
  return status === "/" && freshnessWaitingFor(row, waitingOf) !== null;
}

// The overlay over a whole snapshot, after GMAIL's. Returns `evaluated` itself
// when no row changes, and never writes to it: the per-note cache owns those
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
// GMAIL row out of PENDING stays in GMAIL whatever its agent does, so it only
// counts when its agent starts or stops holding a due decision.
function freshnessReviewAgentsMoved(memo, waitingOf) {
  const evaluated = memo.evaluatedFullByIndex;
  return memo.rows.some((row, index) => {
    const current = evaluated[index] || {};
    const { tier, baseTier, agent } = current;
    if (freshnessIsGmailFromPending(current)) {
      const held = Boolean(current.decideHeld);
      return (held || Boolean(current.decide)) && held !== Boolean(waitingOf(row).agent);
    }
    const canMove = tier === "pending" || tier === "in_review" || (tier === "ref" && baseTier === "pending");
    if (!canMove) return false;
    return !freshnessSameReviewAgent(agent, waitingOf(row).agent);
  });
}
