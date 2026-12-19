// Test helpers for the Today walker-footer panel (family `t`).
try {
  if (
    typeof module !== "undefined" &&
    module.exports &&
    typeof module.exports === "function"
  ) {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      todayWalkerFooterView,
      todayWalkerFooterCurrent,
      todayWalkerFooterRequest,
      todayWalkerFooterSubscribeThemes,
    });
  }
} catch (_error) {
  // Test exports are best-effort.
}
