// Test-facing exports for the merged Outline (bob-cli-y7 merged-outline).
try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      PROSE_OUTLINE_MERGED_CAPABILITY,
      proseOutlineMergedCapable,
      proseOutlineMergedPlan,
      proseOutlineMergedActive,
      proseOutlineMergedHeld,
      proseOutlineMergedLiveSource,
      proseOutlineMergedReportSource,
      proseOutlineMergedJoin,
      proseOutlineMergedSkeleton,
      proseOutlineMergedModel,
      proseOutlineMergedDefaultOpen,
      proseOutlineMergedOnOpenChange,
      proseOutlineMergedHere,
      proseOutlineMergedJumpLine,
      proseOutlineMergedRender,
      proseOutlineMergedPaint,
      proseOutlineMergedResetForTests,
      proseNoteCardHeadingMatches,
      propertyCardCabinetConfiguredOwnRule,
    });
  }
} catch (_) {}
