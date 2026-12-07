// Test-facing exports for the derived Prose cabinet (bob-cli-rz prose).
try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      CABINET_PROSE_KIND,
      CABINET_PROSE_ELIGIBLE_SPECIES,
      cabinetProseDigestOf,
      cabinetProseReadChildren,
      cabinetProseSummaryFor,
      cabinetProseMissingCount,
      cabinetProseAttentionFor,
      cabinetProseProblemsFor,
      cabinetProseOpenSummary,
      cabinetProseAppliesFor,
      cabinetProsePaintKeyFor,
      cabinetProseChildDek,
      cabinetProseBuildBody,
      cabinetProseHandleBuilt,
      cabinetProseScheduleMountedReconcile,
      cabinetTreeRebuildSchedule,
      cabinetTreeRebuildClear,
      cabinetProseClearMountDigests,
      cabinetProseResetForTests,
      cabinetProseRegisterProvider,
      cabinetProseTeardownPlugin,
      BobLedgerToolsCabinetProseMixin,
    });
  }
} catch (_) {}
