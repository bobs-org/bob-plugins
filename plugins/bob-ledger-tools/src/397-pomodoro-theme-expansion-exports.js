// Pomodoro theme expansion test helpers. Sibling fragment so `350-exports.js`
// stays within the 1000-line ceiling and `module.exports.helpers` keeps
// every mirror helper. Never throws.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      POMODORO_THEMES_PLUGIN_DATA_KEY,
      pomodoroThemesSanitizeReport,
      pomodoroThemeIsReservedClockPrefix,
      pomodoroThemeIsReservedAgentTypeName,
      pomodoroThemeSanitizeConfiguredEntries,
      pomodoroThemeResolveExpansion,
      pomodoroThemeRowAccelerator,
      pomodoroThemeTypeAccelerators,
      pomodoroThemeAcceleratorRange,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
