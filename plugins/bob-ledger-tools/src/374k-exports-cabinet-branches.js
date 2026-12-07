try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      CABINET_BRANCHES_KIND,
      cabinetBranchesPath,
      cabinetBranchesChildDek,
      cabinetBranchesReadChildren,
      cabinetBranchesDigestOf,
      cabinetBranchesSummaryFor,
      cabinetBranchesMissingCount,
      cabinetBranchesAttentionFor,
      cabinetBranchesAppliesFor,
      cabinetBranchesPaintKeyFor,
      cabinetBranchesOpenSummary,
      cabinetBranchesBuildBody,
      cabinetBranchesHandleBuilt,
      cabinetBranchesAnyMounted,
      cabinetBranchesScheduleMountedReconcile,
      cabinetTreeRebuildSchedule,
      cabinetTreeRebuildClear,
      CABINET_TREE_REBUILD_LANE,
      CABINET_TREE_REBUILD_MS,
      cabinetBranchesResetForTests,
      cabinetBranchesRegisterProvider,
      cabinetBranchesTeardownPlugin,
      BobLedgerToolsCabinetBranchesMixin,
    });
  }
} catch (_) {}
