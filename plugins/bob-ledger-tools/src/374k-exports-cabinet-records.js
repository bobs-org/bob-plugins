// Test-facing exports for the Track Card Records cabinet.
try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      CABINET_RECORDS_KIND,
      cabinetRecordsAppliesFor,
      cabinetRecordsPaintKeyFor,
      cabinetRecordsBuildBody,
      cabinetRecordsReleaseBody,
      cabinetRecordsReleasePlugin,
      cabinetRecordsRegisterProvider,
      cabinetRecordsTeardownPlugin,
    });
  }
} catch (_) {}
