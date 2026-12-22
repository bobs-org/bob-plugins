// Gmail task test helpers (`111`, `120`, `142q`, `295a`, `295b`). Never throws.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      freshnessApplyGmailOverlays,
      freshnessCompareGmail,
      freshnessEmptyTierCounts,
      freshnessReviewAnswerTier,
      gmailTaskBareTargetIsAmbiguous,
      gmailTaskLinkChildren,
      gmailTaskReplyWire,
      gmailTaskWires,
      gmailTasksChildRows,
      gmailTasksChildrenOf,
      gmailTasksCreateDom,
      gmailTasksNextItem,
      gmailTasksPaint,
      gmailTasksSnapshot,
      gmailTasksView,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
