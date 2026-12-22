// Today Walk test helpers. Sibling fragment so `350-exports.js` stays
// within the 1000-line ceiling. Never throws.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      todayHasPomodorosSection,
      todayBuildCacheMeta,
      todayCacheFields,
      todayBudgetMeterKey,
      todayWalkQueueFromTasks,
      todayWalkTaskKey,
      walkerFooterPushTodayAttention,
      walkerFooterTodayAttentionLabel,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
