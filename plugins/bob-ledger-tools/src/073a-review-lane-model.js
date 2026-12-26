// --- REVIEW lane: pure model -------------------------------------------------
// A `[/]` task is in REVIEW when its own line links an agent that waits on
// Bryan by the `a` walk's rule (`073`); every other visible `[/]` task is
// PENDING. REVIEW is read from the agent note and never stored, so nothing is
// written when an agent returns. `docs/plan.md` in bob-cli has the full rule,
// and the L vectors at
// plugins/bob-ledger-tools/scripts/fixtures/walks/review-lane.json pin it.

// The dashboard lanes. `label` is the badge's name and `section` the `dash.md`
// heading it opens: the PENDING lane's badge says WIP to keep the daily badges
// on one line, and Bryan's heading stays `PENDING Tasks`. The NEW/ROTTEN chips
// own the class `bob-plan-review`, so the REVIEW lane's chips use
// `bob-plan-in-review`.
const DASHBOARD_LANES = Object.freeze({
  review: Object.freeze({ lane: "review", label: "REVIEW", section: "REVIEW Tasks", kind: "in-review", capKey: "maxReview", fallbackCap: 8 }),
  pending: Object.freeze({ lane: "pending", label: "WIP", section: "PENDING Tasks", kind: "pending", capKey: "maxPending", fallbackCap: 10 }),
  next: Object.freeze({ lane: "next", label: "NEXT", section: "NEXT Tasks", kind: "next", capKey: "maxNext", fallbackCap: 15 }),
});
// Tasks' own checkbox shape, for `[/]` alone.
const REVIEW_LANE_LINE_RE = /^[\s>]*(?:[-*+]|\d+[.)]) +\[\/\]/;

function dashboardLaneInfo(lane) {
  return Object.prototype.hasOwnProperty.call(DASHBOARD_LANES, lane) ? DASHBOARD_LANES[lane] : null;
}

// Whether an In Progress task belongs to `lane` (`review` or `pending`).
// `reviewGroupOf(task)` names the group its agent waits in, or null; without
// it, or when it throws, the task stays in PENDING. Exactly one lane says yes.
function reviewLaneSplitMatches(task, lane, reviewGroupOf) {
  let waiting = false;
  try {
    waiting = typeof reviewGroupOf === "function" && Boolean(reviewGroupOf(task));
  } catch (error) {
    waiting = false;
  }
  return waiting === (lane === "review");
}

// The REVIEW badge's tooltip and accessible label. `groups` counts the
// section's tasks by the walk group that holds them. `heading` is the `dash.md`
// heading the badge opens, which is PENDING's when there is no REVIEW section.
function reviewLaneBadgeText(budget, section, cap, todayCount, heading) {
  const groups = budget && budget.groups && typeof budget.groups === "object" ? budget.groups : {};
  const parts = [];
  if (groups.review > 0) parts.push(`${groups.review} to review`);
  if (groups.failed > 0) parts.push(`${groups.failed} failed`);
  if (groups.needs_you > 0) parts.push(`${groups.needs_you} asking you`);
  const snoozed = budget && Number.isInteger(budget.snoozed) ? budget.snoozed : 0;
  const more = [
    todayCount > 0 ? `${todayCount} more in TODAY.` : "",
    snoozed > 0 ? `${snoozed} snoozed until later today.` : "",
  ];
  const waiting = section > 0
    ? `${section} waiting on you${parts.length ? `: ${parts.join(" · ")}` : ""}.`
    : "Nothing here is waiting on you.";
  const over = section > cap ? `, ${section - cap} over the limit` : "";
  return {
    tooltip: [waiting, ...more].filter(Boolean).join(" "),
    aria: [`REVIEW: ${section} of ${cap}${over}.`, waiting, ...more, `Open ${heading} in dash.`]
      .filter(Boolean).join(" "),
  };
}

// The same two texts while the lane has no count. `reason` is Bob's own
// message for a refused `agents:` config; without one, something is loading.
function reviewLaneUnavailableText(budget, heading) {
  const reason = budget && typeof budget.reason === "string" ? budget.reason : "";
  const text = reason
    ? `REVIEW unavailable: ${reason}. Its tasks count as WIP.`
    : "REVIEW unavailable while Tasks, today's plan, or agent notes load.";
  return { tooltip: text, aria: `${text} Open ${heading} in dash.` };
}
