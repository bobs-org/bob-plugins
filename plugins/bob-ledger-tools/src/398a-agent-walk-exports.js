// Agent Walk test helpers (`073`, `123b`, `180b`). Never throws.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      AGENT_WALK_GROUPS,
      agentWalkConfigFromParsed,
      agentWalkConfigLive,
      agentWalkIsLivePath,
      agentWalkLinks,
      agentWalkQueueFromTasks,
      agentWalkerFooterView,
      freshnessFooterPaintAgentAttributes,
      walkerFooterPushAgentAttention,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
