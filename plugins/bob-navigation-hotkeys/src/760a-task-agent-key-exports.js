// Exports for the tests of the "Task card: Agent" key.
try {
  if (typeof module !== "undefined" && module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      taskAgentKeyTarget,
      taskAgentKeyOpensCard,
      taskAgentKeyLanding,
      getCommandHotkey,
    });
  }
} catch (_error) {
  // Test exports are best-effort.
}
