try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      recordCardBeatPlan,
      recordCardBeatFor,
      recordCardHostChoices,
      recordCardBeatContextModel,
      recordCardHostless,
      recordStrandedSame,
      recordStrandedDone,
      recordStrandedFoldsEnvelope,
      RecordStrandedFoldsModal,
      recordUpdateBatchExpect,
      recordUpdateEnvelopeText,
      recordUpdateReportShape,
      recordUpdateApplyBatch,
      BobLedgerToolsStrandedFoldsMixin,
    });
  }
} catch (_) {}
