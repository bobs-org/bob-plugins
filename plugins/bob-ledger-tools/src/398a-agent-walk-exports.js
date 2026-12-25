// Agent Walk and REVIEW lane test helpers (`073`, `073a`, `112`, `123b`, `180b`). Never throws.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      AGENT_WALK_GROUPS,
      agentWalkConfigFromParsed,
      agentWalkConfigLive,
      agentWalkIsLivePath,
      agentWalkLinks,
      agentWalkQueueFromTasks,
      agentWalkWaitingAgent,
      agentWalkerFooterView,
      dashboardLaneInfo,
      freshnessApplyReviewOverlays,
      freshnessCompareReview,
      freshnessReviewDetail,
      freshnessFooterPaintAgentAttributes,
      walkerFooterPushAgentAttention,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
