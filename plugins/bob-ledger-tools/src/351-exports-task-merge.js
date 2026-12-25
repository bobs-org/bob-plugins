// Test exports for the note, section, and places half of api.taskMerge v1.
// Sibling fragment so src/350-exports.js stays under the 1000-line cap.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      TASK_MERGE_FILING_MOBILE_MESSAGE,
      TASK_MERGE_UPDATE_BOB_MESSAGE,
      taskMergeSourceText,
      taskMergeIntoArgs,
      taskMergeDecodeCapability,
      taskMergePlacesDraft,
      taskMergeDecodePlaces,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
