// Public and test-facing exports for the Snapshot sheet.
try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      PROSE_SNAPSHOT_SHEET_MOBILE_NOTICE,
      PROSE_SNAPSHOT_SHEET_MISSING_NOTICE,
      proseSnapshotSheetCleanPath,
      proseSnapshotSheetIsProse,
      proseSnapshotSheetActivePath,
      proseSnapshotSheetPreviewState,
      proseSnapshotSheetDeltaText,
      proseSnapshotSheetToastForKept,
      proseSnapshotSheetToastForResult,
      proseSnapshotSheetUnreadLine,
      proseSnapshotSheetEl,
      ProseSnapshotSheetModal,
      proseSnapshotSheetResolve,
      proseSnapshotSheetPropertyRow,
      BobLedgerToolsSnapshotSheetMixin,
    });
  }
} catch (_) {}
