// Task requirement recognizer helpers, exported beside the task-tag surface.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      drawer_body_title,
      drawer_key,
      recognize_drawer_header,
      heading_for_drawer,
      drawer_for_heading,
      can_create_drawer,
      TASK_REQ_MAX_DEPTH,
      TASK_REQ_GLOBAL_FILTER,
      TASK_REQ_TEACHING_COPY,
      taskReqListItem,
      taskReqParseCheckbox,
      taskReqCarriesGlobalFilter,
      taskMarkdownIndex,
      blockIdsTrailing,
      blockIdsLiveRows,
      BlockIdsInUse,
      taskSaseFences,
      taskReqForest,
      taskReqInfoAtLine,
      taskReqHasOnceTag,
      taskLinkReqStateLabel,
      taskLinkReqIndex,
      taskLinkReqSignature,
      parseMovedLine,
      isManagedMovedLine,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
