// Test exports for api.taskRelate v1 (bridge phase of
// plan:202612/obsidian_moving_relations.md). Sibling fragment so
// src/350-exports.js stays under the 1000-line cap.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      BobLedgerToolsTaskRelateMixin,
      TASK_RELATE_API_VERSION,
      TASK_RELATE_MOBILE_MESSAGE,
      TASK_RELATE_UPDATE_BOB_MESSAGE,
      TASK_RELATE_UPDATE_LEDGER_MESSAGE,
      closeAfterPolicy,
      taskRelateDecodeReport,
      taskRelateDecodeHelp,
      taskRelateLocatorList,
      taskRelatePicksArg,
      taskRelateArgs,
      taskRelateWriteImagesValid,
      taskRelateVaultRelativePathValid,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
