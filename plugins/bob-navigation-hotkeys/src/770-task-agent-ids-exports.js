// Agent-ID index and ranker exports for tests (bob-task-agent-ids-twin-v1).
if (typeof module !== "undefined" && module.exports && module.exports.helpers) {
  Object.assign(module.exports.helpers, {
    TaskAgentIdIndex,
    openTaskAgentIdIndex,
    taskAgentFolder,
    taskAgentIdScore,
    taskAgentIdTerms,
    taskAgentIdParts,
    matchTaskAgentTerms,
    matchTaskAgentQuery,
    compareTaskAgentMatches,
    renderSendTaskRow,
    openTaskStageAgentIds,
  });
}
