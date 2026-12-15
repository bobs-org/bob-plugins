// Agent-link stripper exports for tests (bob-agent-links-twin-v1), with the
// Pomodoro clock label that calls it. New fragment so `350-exports.js` stays
// under its line cap.
if (typeof module !== "undefined" && module.exports && module.exports.helpers) {
  Object.assign(module.exports.helpers, {
    stripAgentLinks,
    pomodoroClockTaskLabel,
  });
}
