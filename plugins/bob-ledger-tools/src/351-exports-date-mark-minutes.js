// Task date marks: test-facing exports for the minute model, the companion
// locator, the Live Preview line plan, the rendered-view carriers, the
// Tasks-row line, and keyboard/touch inspection.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      DATE_MARK_MINUTE_FIELDS,
      dateMarkStrictTime,
      dateMarkStrictLead,
      dateMarkLeadText,
      dateMarkMinuteOptions,
      dateMarkInstantSources,
      dateMarkInstantOptions,
      dateMarkInstantResolverCalls,
      dateMarkLiveLinePlan,
      DATE_MARK_INSTANT_CARRIER_CLASS,
      DATE_MARK_INSTANT_SEPARATOR_CLASS,
      dateMarkInstantFieldsInText,
      buildDateMarkInstantCarrier,
      dateMarkConfirmInstantCarrier,
      dateMarkInstantCarrierInfo,
      dateMarkInstantCarriersUnder,
      dateMarkDayBucket,
      dateMarkBucketAccepts,
      dateMarkInspectTarget,
      dateMarkTooltipFunctions,
      tasksDateMarkRowParts,
      tasksDateMarkDescriptionSource,
      tasksDateMarkRowLine,
      tasksDateMarkRowInstants,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
