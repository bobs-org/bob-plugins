// Requirement birth minutes: test-facing exports for the req-instants twin,
// the `api.reqInstants` document context and gate, and the requirement date
// marks.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      REQ_INSTANTS_KEY,
      REQ_INSTANTS_ISSUE,
      reqInstantsParseMinute,
      reqInstantsMaskInlineCode,
      reqInstantsHeadRest,
      reqBirth,
      reqBirthInRest,
      reqBirthInText,
      reqBirthPeel,
      reqBirthPlace,
      reqBirthRemove,
      reqBirthStamp,
      reqBirthIsSameMinute,
      reqBirthIsRecurringLine,
      reqBirthReferenceMinute,
      reqBirthEffective,
      reqInstantsWriteContext,
      reqInstantsGateIn,
      createReqInstantsApi,
      dateMarkReqSource,
      dateMarkReqOptions,
      dateMarkReqModel,
      dateMarkReqLivePlan,
      dateMarkReqStampedLineNumbers,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
