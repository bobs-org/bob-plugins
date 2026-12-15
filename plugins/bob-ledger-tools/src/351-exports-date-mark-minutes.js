// Task date marks: test-facing exports for the minute model, the companion
// locator, and the Live Preview line plan.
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
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
