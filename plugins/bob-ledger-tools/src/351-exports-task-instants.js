// Task birth and close minutes: test-facing exports for the instant
// resolver, the shared trailing-run scan, and the title cleaners that must
// drop the companions.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      TASK_INSTANTS_KEYS,
      TASK_INSTANTS_ISSUE,
      taskInstants,
      taskInstantsParseMinute,
      taskInstantsPlace,
      taskInstantsRemove,
      taskInstantsMaskInlineCode,
      createTaskInstantsApi,
      freshnessTrailingRun,
      freshnessPeelTrailingCompanions,
      freshnessRemoveRangesCollapsing,
      taskReqOwnerName,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
