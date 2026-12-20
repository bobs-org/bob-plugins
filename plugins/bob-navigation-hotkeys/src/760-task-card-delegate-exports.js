// Task Card Delegate exports for unit and stage-UI tests. Sibling fragment so
// src/700-exports.js stays under the 1000-line cap.
try {
  if (typeof module !== "undefined" && module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      TASK_CARD_DELEGATE_CONFIG_SECTION,
      TASK_CARD_DELEGATE_CONFIG_KEY,
      TASK_CARD_DELEGATE_PREVIEW_TIMEOUT_MS,
      TASK_CARD_DELEGATE_MODE_SPECS,
      TASK_CARD_DELEGATE_SASE_CANDIDATES,
      taskCardDelegateEnabled,
      taskCardDelegateHasAgentLink,
      taskCardDelegateCurrentTag,
      taskCardDelegateAvailability,
      taskCardDelegateTargetFromSession,
      taskCardDelegatePreviewArgs,
      taskCardDelegateSafeProject,
      taskCardDelegateIsMobile,
      taskCardDelegateFindSaseExecutable,
      taskCardDelegateSpawnEnv,
      parseTaskCardDelegatePreviewResponse,
      taskCardDelegateLoadingRows,
      buildTaskCardDelegateLoadingState,
      buildTaskCardDelegateErrorState,
      buildTaskCardDelegateReadyState,
      taskCardDelegateBanner,
      taskCardDelegateFilterRows,
      taskCardDelegateMergeAgentReport,
      taskCardDelegatePlanTagEdit,
      taskCardDelegateRecipe,
      taskCardDelegateEditRecipe,
      taskCardDelegateMergeRecipe,
      taskCardDelegatePlanPreset,
      runTaskCardDelegatePreview,
      BulletPropertyPickerTaskCardDelegateStageMixin,
    });
  }
} catch (_error) {}
