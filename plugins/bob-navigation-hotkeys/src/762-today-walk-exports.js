// Today-walk test helpers. Sibling fragment so `700-exports.js` stays
// within the 1000-line ceiling. Never throws.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      getTodayWalkApi,
      todayWalkResolveEntryLine,
      buildTodayWalkAnchor,
      resolveTodayWalkOrigin,
      planTodayWalkJump,
      planTodayWalkGroupJump,
      buildTodayWalkNoticeModel,
      buildTodayWalkEmptyNoticeModel,
      formatTodayWalkNoticeText,
      renderTodayWalkNoticeFragment,
      renderTodayWalkEmptyFragment,
      showTodayWalkNotice,
      todayWalkReadWorkLog,
      todayWalkFormatWakeClock,
      TODAY_WALK_API_REQUIRED_NOTICE,
      TODAY_WALK_TASKS_NOTICE,
      TODAY_WALK_TODAY_NOTICE,
      TODAY_WALK_STALE_NOTICE,
      TODAY_WALK_JUMP_FAILURE_NOTICE,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
