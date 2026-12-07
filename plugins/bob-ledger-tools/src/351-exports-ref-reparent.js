// Test exports for api.refReparent v1 (reparent-service phase of
// plan:202612/ref_reparent_obsidian_gestures.md). Sibling fragment so
// src/350-exports.js stays under the 1000-line cap.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      BobLedgerToolsRefReparentMixin,
      REF_REPARENT_API_VERSION,
      REF_REPARENT_CAPABILITY,
      REF_REPARENT_MOBILE_MESSAGE,
      REF_REPARENT_UPDATE_BOB_MESSAGE,
      REF_REPARENT_APPLY_TIMEOUT_MS,
      REF_REPARENT_PREVIEW_TIMEOUT_MS,
      REF_REPARENT_CANDIDATE_TTL_MS,
      refReparentNotePath,
      refReparentRouteOf,
      refReparentRouteValid,
      refReparentArgs,
      refReparentCaptureOutput,
      refReparentDecodeEnvelope,
      refReparentClassify,
      refReparentLocalResult,
      refReparentClassifyCatalogOutcome,
      refReparentReportHasCapability,
      refReparentCandidateArgs,
      refReparentDecodeTargets,
      refReparentTargetEligible,
      refReparentCandidatesFromReport,
      refReparentCandidateRows,
      refReparentConsequenceLines,
      refReparentDescribe,
      // Shared home picker (reparent-surfaces phase).
      BobLedgerToolsRefReparentPickerMixin,
      RefReparentPickerModal,
      REF_REPARENT_PICKER_API_VERSION,
      REF_REPARENT_PICKER_PREVIEW_DEBOUNCE_MS,
      REF_REPARENT_PICKER_ROW_LIMIT,
      refReparentPickerFallbackNotice,
      refReparentPickerTypeNames,
      refReparentIsRefLibraryNote,
      refReparentPickerCurrentParentRoute,
      refReparentPickerFrontmatter,
      refReparentPickerNoteExists,
      refReparentPickerHueFor,
      refReparentPickerSaveViews,
      refReparentPickerRelatedPaths,
      refReparentPickerRevalidate,
      refReparentPickerRefresh,
      refReparentPickerCreateSession,
      refReparentPickerRerank,
      refReparentPickerSelectedRow,
      refReparentPickerPreviewValid,
      refReparentPickerSchedulePreview,
      refReparentPickerRunPreview,
      refReparentPickerPreviewText,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
