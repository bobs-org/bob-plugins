// Test-facing exports for the Beats sheet: opening, keys, queue, and modal.
try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      beatsParkedValue,
      beatsParkedSheetSections,
      beatsUnsectionedSection,
      beatsPlanSections,
      beatsMatchQuery,
      beatsSheetResolve,
      beatsSheetOpening,
      beatsSheetMove,
      beatsSheetMoveSection,
      beatsSheetBeats,
      beatsSheetProject,
      beatsSheetPatchFromOps,
      beatsSheetOrderPeers,
      beatsSheetHostChoices,
      beatsSheetMoveSections,
      beatsSheetResolveGesture,
      beatsSheetConfirmFor,
      beatsSheetArrangeMenu,
      beatsSheetEnqueue,
      beatsSheetUndo,
      beatsSheetUndoTarget,
      beatsSheetQueue,
      beatsSheetShown,
      beatsSheetPaint,
      beatsSheetResetForTests,
      BeatsSheetModal,
      BobLedgerToolsBeatsSheetMixin,
    });
  }
} catch (_) {}
