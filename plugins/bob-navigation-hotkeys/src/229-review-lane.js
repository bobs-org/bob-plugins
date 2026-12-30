// --- REVIEW lane in notices and on the Task Card -----------------------------
// A `[/]` task whose linked agent waits on Bryan is in REVIEW, and every other
// `[/]` task is PENDING. Bob Ledger Tools owns that rule (`api.isInReview`);
// this file only asks. Without it, or with an older ledger-tools, every `[/]`
// task is PENDING. Every function is synchronous and never throws.
const LANE_PRUNE_HINT = "prune at the weekly review";
const LANE_REVIEW_HINT = "walk them with ]a";

// `(rawLine, path) => boolean`, or null when ledger-tools cannot say. It asks
// about the line as `[/]`, so a task about to start gets the lane it lands in.
function getLedgerIsInReview(app) {
  try {
    const plugins = app && app.plugins && app.plugins.plugins;
    const holder = plugins && plugins["bob-ledger-tools"];
    const api = holder && holder.api;
    if (!api || typeof api.isInReview !== "function") {
      return null;
    }
    return (rawLine, path) => {
      try {
        const originalMarkdown = replaceObsidianTaskCheckboxStatus(rawLine, "/");
        return api.isInReview({ originalMarkdown, path }) === true;
      } catch (error) {
        return false;
      }
    };
  } catch (error) {
    return null;
  }
}

// Whether a live line is `[/]` and in REVIEW now, so its keep never decides.
// The status comes first: `getLedgerIsInReview` would read a Next line as `[/]`.
function isLineInReviewLane(app, rawLine, path) {
  if (getObsidianTaskCheckboxStatus(rawLine) !== "/") {
    return false;
  }
  const isInReview = getLedgerIsInReview(app);
  return isInReview !== null && isInReview(rawLine, String(path || ""));
}

function reviewLaneTargetKey(path, line) {
  return `${path || ""}::${line}`;
}

// The targets whose `[/]` line is, or would be, in REVIEW. `path` is the note
// for targets that do not carry their own.
function readReviewLaneTargets(isInReview, targets, path) {
  const keys = new Set();
  for (const target of Array.isArray(targets) ? targets : []) {
    const rawLine = String((target && target.rawLine) || "");
    const status = getObsidianTaskCheckboxStatus(rawLine);
    if (status !== "/" && status !== "*") {
      continue;
    }
    const notePath = String(target.path || path || "");
    if (isInReview(rawLine, notePath)) {
      keys.add(reviewLaneTargetKey(notePath, target.line));
    }
  }
  return keys;
}

// How many of one note's lane moves left or entered REVIEW. `laneBudgets` must
// come from a `readLaneBudgets` call that was given the same targets.
function countReviewLaneMoves(laneBudgets, path, moves) {
  const keys = laneBudgets && laneBudgets.reviewTargets;
  if (!(keys instanceof Set) || !Array.isArray(moves)) {
    return 0;
  }
  return moves.filter(
    (move) =>
      (move.fromStatus === "/" || move.toStatus === "/") &&
      keys.has(reviewLaneTargetKey(path, move.line)),
  ).length;
}

// The released tasks of every planned note, counted by the lane each one left.
function countReleasedLanes(planned, laneBudgets) {
  let releasedNextCount = 0;
  let releasedPendingCount = 0;
  let releasedReviewCount = 0;
  for (const { path, plan } of planned) {
    const released = plan.released || [];
    const inProgress = released.filter((entry) => entry.fromStatus === "/").length;
    const review = countReviewLaneMoves(laneBudgets, path, released);
    releasedNextCount += released.filter((entry) => entry.fromStatus === "*").length;
    releasedReviewCount += review;
    releasedPendingCount += inProgress - review;
  }
  return { releasedNextCount, releasedPendingCount, releasedReviewCount };
}

// ` · LANE after/cap` for each lane with a budget, in the order given, plus a
// red dot and one copy of the lane's hint when it ends over its cap.
function laneBudgetSuffix(lanes) {
  const parts = [];
  const hints = new Set();
  for (const { label, budget, delta, hint } of lanes) {
    if (!budget) {
      continue;
    }
    const count = Math.floor(Number(budget.count));
    const cap = Math.floor(Number(budget.cap));
    if (!Number.isFinite(count) || !Number.isFinite(cap)) {
      continue;
    }
    const after = Math.max(0, count + delta);
    parts.push(`${label} ${after}/${cap}`);
    if (after > cap && !hints.has(hint)) {
      hints.add(hint);
      parts.push(`🔴 · ${hint}`);
    }
  }
  return parts.length > 0 ? ` · ${parts.join(" · ")}` : "";
}

// The REVIEW entry for `laneBudgetSuffix`, or nothing when none of its tasks
// moved.
function reviewLaneSuffixEntry(laneBudgets, moved, delta) {
  return moved > 0
    ? [{ label: "REVIEW", budget: laneBudgets && laneBudgets.review, delta, hint: LANE_REVIEW_HINT }]
    : [];
}
