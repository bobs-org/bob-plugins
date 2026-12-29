// Task anatomy forest and mark helpers, exported beside the task-req surface.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      taskAnatomyForest,
      taskAnatomyForestForDoc,
      TASK_ANATOMY_MARK_ROLES,
      TASK_ANATOMY_MARK_ATTRS,
      TASK_ANATOMY_LOG_EMOJI,
      TASK_ANATOMY_IDENTITY_EMOJI,
      taskAnatomyIdentityEmojiPattern,
      taskAnatomyEmojiRange,
      taskAnatomyLogEmojiRange,
      taskAnatomyDirectLogCounts,
      taskAnatomySasePillAttrs,
      taskAnatomyMarkModelForDoc,
      agentLogEntryHead,
      agentLogOwnsItem,
      BobLedgerToolsTaskAnatomyMarksMixin,
      BOB_LINK_LABEL_EMOJI_RE,
      dependencyChipLabelFill,
      dependencyReadingInsertLabel,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
