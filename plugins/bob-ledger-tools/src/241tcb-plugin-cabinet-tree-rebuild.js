// Shared delayed tree-index rebuild for the Prose and Branches cabinets.
// Vault create/delete/rename used to start duplicate 1,200 ms timers; both
// now share this scheduler and run the rebuild through a burst lane.
const CABINET_TREE_REBUILD_LANE = "cabinet-tree-rebuild";
const CABINET_TREE_REBUILD_MS = 1200;

function cabinetTreeRebuildRun(plugin, forceRebuild) {
  try {
    if (forceRebuild) plugin.navGroupsTreeBumpGeneration?.();
    if (typeof plugin.navGroupsTreeTablesFresh === "function"
      && plugin.navGroupsTreeTablesFresh() !== true) {
      plugin.navGroupsTreeScheduleWarm?.();
    } else if (forceRebuild) {
      plugin.navGroupsTreeScheduleWarm?.();
    }
  } catch (_) {}
  try { if (typeof cabinetProseScheduleMountedReconcile === "function") cabinetProseScheduleMountedReconcile(plugin); } catch (_) {}
  try { if (typeof cabinetBranchesScheduleMountedReconcile === "function") cabinetBranchesScheduleMountedReconcile(plugin); } catch (_) {}
}

function cabinetTreeRebuildClear(plugin) {
  if (!plugin) return false;
  const timer = plugin.cabinetTreeRebuildTimer;
  plugin.cabinetTreeRebuildTimer = null;
  plugin.cabinetTreeRebuildForce = false;
  if (timer != null) {
    try {
      if (typeof plugin.albumClearTimeout === "function") plugin.albumClearTimeout(timer);
      else clearTimeout(timer);
    } catch (_) {}
  }
  try { plugin.burstRefreshCoordinator?.cancel?.(CABINET_TREE_REBUILD_LANE); } catch (_) {}
  return true;
}

function cabinetTreeRebuildSchedule(plugin, options = {}) {
  try {
    if (!plugin) return false;
    if (plugin.cabinetBranchesUnregister === null && plugin.cabinetProseUnregister === null) return false;
    plugin.cabinetTreeRebuildForce = Boolean(plugin.cabinetTreeRebuildForce) || options.forceRebuild === true;
    const work = () => {
      const force = plugin.cabinetTreeRebuildForce === true;
      plugin.cabinetTreeRebuildForce = false;
      plugin.cabinetTreeRebuildTimer = null;
      cabinetTreeRebuildRun(plugin, force);
    };
    const coordinator = plugin.burstRefreshCoordinator;
    if (coordinator && typeof plugin.burstRefreshScheduleLane === "function"
      && (coordinator.isActive() || coordinator.hasQueued(CABINET_TREE_REBUILD_LANE))) {
      if (plugin.cabinetTreeRebuildTimer != null) {
        try {
          if (typeof plugin.albumClearTimeout === "function") plugin.albumClearTimeout(plugin.cabinetTreeRebuildTimer);
          else clearTimeout(plugin.cabinetTreeRebuildTimer);
        } catch (_) {}
        plugin.cabinetTreeRebuildTimer = null;
      }
      plugin.burstRefreshScheduleLane(CABINET_TREE_REBUILD_LANE, "cabinetTreeRebuildTimer", work);
      return true;
    }
    if (plugin.cabinetTreeRebuildTimer != null) return true;
    const schedule = typeof plugin.albumSetTimeout === "function"
      ? (fn, ms) => plugin.albumSetTimeout(fn, ms)
      : (fn, ms) => setTimeout(fn, ms);
    plugin.cabinetTreeRebuildTimer = schedule(() => {
      plugin.cabinetTreeRebuildTimer = null;
      if (typeof plugin.burstRefreshRunLane === "function") {
        plugin.burstRefreshRunLane(CABINET_TREE_REBUILD_LANE, work);
      } else {
        work();
      }
    }, CABINET_TREE_REBUILD_MS);
    return true;
  } catch (_) {
    return false;
  }
}
