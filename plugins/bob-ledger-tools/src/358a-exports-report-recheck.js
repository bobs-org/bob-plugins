// Shared recheck rules of the vault reports, exported for tests.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      REPORT_MAX_AGE_MS,
      REPORT_WRITE_QUIET_MS,
      REPORT_WRITE_MAX_WAIT_MS,
      REPORT_PROMPT_DELAY_MS,
      reportDisplayState,
      reportIdentityKey,
      reportOutputUnchanged,
    });
  }
} catch (error) {
  // Export registration never throws outside Node tests.
}
