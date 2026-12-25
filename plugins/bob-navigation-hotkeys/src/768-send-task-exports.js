if (typeof module !== "undefined" && module.exports && module.exports.helpers) {
  Object.assign(module.exports.helpers, {
    SEND_TASK_KIND_ORDER,
    SEND_TASK_RECORD_LIMIT,
    readSendTaskBox,
    collectSendTaskNotes,
    buildSendTaskNoteRows,
    resolveSendTaskNote,
    readSendTaskSection,
    nextSendTaskSectionRequest,
    buildSendTaskSectionRows,
    sendTaskConfirmReasons,
    formatSendTaskConfirm,
    countSendTaskNotes,
    formatTaskFiledNotice,
    describeSendTaskPreview,
    SEND_TASK_PREVIEW_SETTLE_MS,
  });
}
