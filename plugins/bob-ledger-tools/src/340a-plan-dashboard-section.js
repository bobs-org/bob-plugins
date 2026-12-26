// Daily REVIEW/PENDING/NEXT presentation uses the dashboard section budget.
// A supplied budget (including unavailable nulls) is used as-is and
// never replaced with an ungated whole-lane fallback. Standalone
// callers without a prepared budget compute the same section through
// dashboardLaneBudgetFromTasks when Tasks data is present. The section
// excludes planned-today (`isToday || isSnoozed`); the whole-lane count
// keeps its usual lane predicate (`docs/plan.md`, "Snoozed forecast").
function unavailablePlanDashboardBudget(effective, lane) {
  return {
    section: null,
    lane: null,
    count: null,
    laneCount: null,
    cap: effective[(dashboardLaneInfo(lane) || DASHBOARD_LANES.pending).capKey],
    over: false,
    today: null,
  };
}

function resolvePlanDashboardBudget(
  supplied,
  taskList,
  day,
  effective,
  lane,
  isTodayPredicate,
  hasTasks,
  isSnoozedPredicate,
  reviewGroupOf,
) {
  if (supplied !== undefined) {
    if (!supplied || typeof supplied !== "object") {
      return unavailablePlanDashboardBudget(effective, lane);
    }
    return supplied;
  }
  if (!hasTasks) {
    return unavailablePlanDashboardBudget(effective, lane);
  }
  try {
    return dashboardLaneBudgetFromTasks(
      taskList,
      day,
      effective,
      lane,
      isTodayPredicate,
      typeof isSnoozedPredicate === "function" ? isSnoozedPredicate : () => false,
      reviewGroupOf,
    );
  } catch (error) {
    return unavailablePlanDashboardBudget(effective, lane);
  }
}

// One lint per lane whose badge is over its cap, in `bob plan`'s order. Each
// names its badge, so PENDING's says WIP here and PENDING in `bob plan`. They
// only warn: nothing is refused.
function planLaneCapWarnings(nextModel, pendingModel, reviewModel) {
  return [
    [nextModel, "NEXT", PLAN_LINT_NEXT_CAP, "release some with Alt+N"],
    [pendingModel, DASHBOARD_LANES.pending.label, PLAN_LINT_PENDING_CAP, "release some with Alt+N"],
    [reviewModel, "REVIEW", PLAN_LINT_REVIEW_CAP, "walk them with ]a"],
  ]
    .filter(([model]) => model.placeholder === false && model.sectionOver)
    .map(([model, label, code, advice]) => ({
      code,
      message: `${label} has ${model.section}/${model.cap} tasks; ${advice}`,
    }));
}
