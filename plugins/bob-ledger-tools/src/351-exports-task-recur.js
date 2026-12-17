// The recurring-task twin is an independently versioned plugin API.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      taskRecurParseRule,
      taskRecurRuleFromLine,
      taskRecurNormalizeShorthand,
      taskRecurDescribe,
      taskRecurNextDates,
      taskRecurUpcoming,
      taskRecurFirstOnOrAfter,
      taskRecurMintOccurrenceId,
      taskRecurIsMintedOccurrenceId,
      taskRecurPlanClose,
      taskRecurPlanReopenReversal,
      taskRecurArchivePath,
      taskRecurArchiveIds,
      taskRecurAutoLinkScopeFromConfig,
      taskRecurTaskRows,
      taskRecurChildren,
      taskRecurRelationEntries,
      taskRecurParseRelationId,
      taskRecurBlockEnd,
      createTaskRecurApi,
      taskRecurCommitClose,
      taskRecurCommitReopenReversal,
      taskRecurFormatCloseNotice,
      taskRecurFormatReopenNotice,
      taskRecurMapPlanKindToCode,
    });
  }
} catch (_error) {
  // Test exports are best-effort.
}
