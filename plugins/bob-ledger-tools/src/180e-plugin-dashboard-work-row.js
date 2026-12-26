// The Work row of `dash.md`: REVIEW sits right before WIP although the note's
// own script asks only for PENDING, and each lane badge opens a heading that
// `dash.md` has. The badges themselves are drawn in `180`.

// Only that row is paired. Any other caller gets the one lane it asked for.
function isDashboardWorkRow(parent, sourcePath) {
  if (!parent || typeof sourcePath !== "string" || !sameVaultPath(sourcePath, READY_DASH_PATH)) return false;
  return String(parent.className || "").split(/\s+/).includes("dashboard-badges")
    && typeof parent.getAttribute === "function"
    && parent.getAttribute("aria-label") === "Work badges";
}

class BobLedgerToolsDashboardWorkRowMixin {
  // `api.renderDashboardLaneBadge(parent, { lane, sourcePath, component })`.
  // Returns the badge of the lane that was asked for.
  renderDashboardLaneBadge(parent, options = {}) {
    const lane = options && options.lane;
    const pairs = (lane === "review" || lane === "pending") && isDashboardWorkRow(parent, options.sourcePath);
    if (!pairs) return this.renderDashboardLaneWidget(parent, options);
    const review = this.dashboardRowBadge(parent, "review")
      || this.renderDashboardLaneWidget(parent, { ...options, lane: "review" });
    const badge = lane === "review" ? review : this.renderDashboardLaneWidget(parent, options);
    try {
      const wip = this.dashboardRowBadge(parent, "pending");
      if (review && wip && wip.previousElementSibling !== review) parent.insertBefore(review, wip);
    } catch (error) {
      // Both badges are drawn; only their order is best-effort.
    }
    return badge;
  }

  // The live badge this row already holds for a lane, or null.
  dashboardRowBadge(parent, lane) {
    for (const widget of this.dashboardLaneWidgets || []) {
      if (widget.lane === lane && widget.el && widget.el.parentNode === parent) return widget.el;
    }
    return null;
  }

  // The `dash.md` heading a lane's badge opens. A REVIEW section is optional:
  // without one, those tasks are listed under `PENDING Tasks`. Until Obsidian
  // knows the note's headings, REVIEW keeps its own.
  dashboardLaneHeading(lane) {
    const { lane: known, section } = dashboardLaneInfo(lane) || DASHBOARD_LANES.pending;
    if (known !== "review") return section;
    try {
      const file = this.app.vault.getAbstractFileByPath(READY_DASH_PATH);
      const cache = file ? this.app.metadataCache.getFileCache(file) : null;
      const names = ((cache && cache.headings) || []).map((item) => String(item.heading).trim().toLowerCase());
      const has = (heading) => names.includes(heading.toLowerCase());
      const fallback = DASHBOARD_LANES.pending.section;
      return !has(section) && has(fallback) ? fallback : section;
    } catch (error) {
      return section;
    }
  }

  dashboardLaneTarget(lane) {
    return `dash#${this.dashboardLaneHeading(lane)}`;
  }
}
