// Notice v7: `agent_starts`, the tagged tasks that this completion lets go
// (docs/task-relations.md §24). The card's receipt counts them. A completion
// with nothing else to report has no card: the cycler's one line says it all.

const buildUnblockedNoticeModelBeforeAgentStarts = buildUnblockedNoticeModel;
buildUnblockedNoticeModel = function buildUnblockedNoticeModelWithAgentStarts(model, options = {}) {
  const view = buildUnblockedNoticeModelBeforeAgentStarts(model, options);
  const starts = model && Array.isArray(model.agent_starts) ? model.agent_starts.length : 0;
  if (!view || !starts) return view;
  const receipt = agentWaitCopyReceipt(model.predecessors || [], starts);
  return Object.freeze({ ...view, receipt, text: `${receipt}\n${view.text}` });
};

try {
  if (typeof module !== "undefined" && module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, { buildUnblockedNoticeModel });
  }
} catch (_error) {
  // Exports are for tests only.
}
