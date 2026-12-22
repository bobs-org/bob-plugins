// Agent-walk test helpers. Sibling fragment so `700-exports.js` stays
// within the 1000-line ceiling.
try {
  Object.assign(module.exports.helpers, {
    AGENT_WALK_API_REQUIRED_NOTICE,
    AGENT_WALK_JUMP_FAILURE_NOTICE,
    AGENT_WALK_STALE_NOTICE,
    AGENT_WALK_VIM_KEYS,
    agentWalkQueueNoticeModel,
    agentWalkResolveEntry,
    buildAgentWalkAnchor,
    buildAgentWalkNoticeModel,
    planAgentWalkJump,
    renderAgentWalkNoticeFragment,
    showAgentWalkNotice,
  });
} catch (error) {
  // Test exports are best-effort.
}
