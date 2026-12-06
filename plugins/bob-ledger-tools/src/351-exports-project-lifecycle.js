// Test exports for api.projectLifecycle v1.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      BobLedgerToolsProjectLifecycleMixin,
      PROJECT_LIFECYCLE_API_VERSION,
      PROJECT_LIFECYCLE_MOBILE_MESSAGE,
      projectLifecycleDecodeReport,
      projectLifecycleDecodeHelp,
      projectLifecycleArgs,
      projectLifecyclePathArg,
    });
  }
} catch (_error) {
  // Test exports are best-effort.
}
