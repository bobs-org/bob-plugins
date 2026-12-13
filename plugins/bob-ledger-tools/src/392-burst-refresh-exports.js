if (typeof module !== "undefined" && module.exports && module.exports.helpers) {
  Object.assign(module.exports.helpers, {
    createBurstRefreshCoordinator,
    FRESHNESS_MEMO_SLICE_LANE,
    FRESHNESS_MEMO_MAX_STALE_MS,
  });
}
