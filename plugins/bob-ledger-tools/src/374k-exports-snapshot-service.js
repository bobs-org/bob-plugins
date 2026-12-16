// Public and test-facing exports for the shared SnapshotService.
try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      SNAPSHOT_SERVICE_READ_CAPABILITY,
      SNAPSHOT_SERVICE_WRITE_CAPABILITY,
      SNAPSHOT_SERVICE_START_DELAY_MS,
      SNAPSHOT_SERVICE_REFRESH_DELAY_MS,
      SNAPSHOT_SERVICE_SOURCE_DELAY_MS,
      SNAPSHOT_SERVICE_UNSUPPORTED_RETRY_MS,
      snapshotServicePath,
      snapshotServiceNotePath,
      snapshotServiceRoute,
      snapshotServiceIsReferencePath,
      snapshotServiceCleanLabel,
      snapshotServiceLabelValid,
      snapshotServiceProsePreviewArgs,
      snapshotServiceProseWriteArgs,
      snapshotServiceKeepArgs,
      snapshotServiceListArgs,
      snapshotServiceDecodeCliJson,
      snapshotServiceKeptFromStderr,
      snapshotServiceSha256Hex,
      snapshotServiceSameText,
      snapshotServiceKeepResult,
      snapshotServiceDecodeSubject,
      snapshotServiceDecodeList,
      snapshotServiceSupported,
      snapshotServiceIndex,
      snapshotServiceSubjectFor,
      snapshotServiceReadingFor,
      snapshotServiceSpawnCapture,
      snapshotServiceRefusal,
      BobLedgerToolsSnapshotServiceMixin,
      BobLedgerToolsSnapshotWritesMixin,
    });
  }
} catch (_) {}
