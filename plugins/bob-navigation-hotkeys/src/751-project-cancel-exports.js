if (typeof module !== "undefined" && module.exports && module.exports.helpers) {
  Object.assign(module.exports.helpers, {
    PROJECT_CANCEL_FALLBACK_CHIP,
    PROJECT_CANCEL_CLOSED_DESTINATION_HINT,
    PROJECT_CANCEL_ARM_TASK_LIMIT,
    getProjectLifecycleApi,
    findProjectLifecycleTaskLine,
    projectPrjIsClosed,
    describeLoneProjectCancelTarget,
    projectCancelScopePhrase,
    countOpenProjectChildren,
    projectCancelNeedsArming,
    projectCancelArmingHint,
    formatProjectCancelStageRows,
    formatProjectCancelNotice,
    formatProjectSettleChip,
    mailCloseTargetsFromProjectCascade,
    projectCancelSnapshotPaths,
    projectCancelRefusalMessage,
    projectCancelBuildUndoRestores,
    BulletPropertyPickerProjectCancelMixin,
    BobNavigationHotkeysProjectCancelMixin,
  });
}
