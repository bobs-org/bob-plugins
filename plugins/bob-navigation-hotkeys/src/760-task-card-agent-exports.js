// Task Card Agent exports for unit and stage tests. Sibling fragment so
// src/700-exports.js stays under the 1000-line cap.
try {
  if (typeof module !== "undefined" && module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      TASK_CARD_AGENT_STAGE,
      taskCardAgentEnabled,
      taskCardAgentAvailability,
      taskCardAgentTargetFromSession,
      taskCardAgentPreviewArgs,
      taskCardAgentSafeProject,
      taskCardAgentFindSaseExecutable,
      parseTaskCardAgentPreview,
      runTaskCardAgentPreview,
      taskCardAgentRetiredTag,
      taskCardAgentTagEdit,
      taskCardAgentSavedRecipe,
      taskCardAgentCaret,
      taskCardAgentRefusalRow,
      taskCardAgentRowDetail,
      taskCardAgentRelocate,
      taskCardAgentDigestMatches,
      taskCardAgentPreviewIsCurrent,
      taskCardAgentEligibility,
      taskCardAgentRecipeProblem,
      taskCardAgentSession,
      taskCardAgentDraft,
      taskCardAgentChoose,
      taskCardAgentToggleExtra,
      taskCardAgentLaunchPlan,
      taskCardAgentEditPlan,
      taskCardAgentView,
      taskCardAgentFolder,
      taskCardAgentLinks,
      taskCardAgentRuns,
      taskCardAgentRunLine,
      taskCardAgentRunAgain,
      taskCardAgentRunView,
      BulletPropertyPickerTaskCardAgentStageMixin,
    });
  }
} catch (_error) {}
