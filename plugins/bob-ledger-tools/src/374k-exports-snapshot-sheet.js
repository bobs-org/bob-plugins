// Public and test-facing exports for the Snapshot sheet.
try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      PROSE_SNAPSHOT_SHEET_MOBILE_NOTICE,
      PROSE_SNAPSHOT_SHEET_MISSING_NOTICE,
      proseSnapshotSheetCleanPath,
      proseSnapshotSheetIsProse,
      proseSnapshotSheetActivePath,
      proseSnapshotSheetModel,
      proseSnapshotSheetDeltaText,
      proseSnapshotSheetToast,
      proseSnapshotSheetUnreadLine,
      ProseSnapshotSheetModal,
      proseSnapshotSheetPropertyRow,
      NOTE_SNAPSHOT_SHEET_REFUSED_SPECIES,
      NOTE_SNAPSHOT_SHEET_CLOSING_CODES,
      noteSnapshotSheetIsMail,
      noteSnapshotSheetSpecies,
      noteSnapshotSheetSpeciesFromBob,
      noteSnapshotSheetMeasureText,
      noteSnapshotSheetMembersText,
      noteSnapshotSheetKeepsText,
      noteSnapshotSheetTargetDrift,
      noteSnapshotSheetUnreadLine,
      noteSnapshotSheetOptionRows,
      noteSnapshotSheetModel,
      noteSnapshotSheetApplyHue,
      BobLedgerToolsSnapshotSheetMixin,
    });
  }
} catch (_) {}
