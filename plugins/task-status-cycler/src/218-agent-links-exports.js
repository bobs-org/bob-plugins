// Agent-link stripper exports for tests (bob-agent-links-twin-v1), with the
// task-title helpers that call it.
if (typeof module !== "undefined" && module.exports && module.exports.helpers) {
  Object.assign(module.exports.helpers, {
    stripAgentLinks,
    pomodoroClockTaskLabel,
    successorDisplayText,
  });
}
