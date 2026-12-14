// Public and test-facing exports for the derived Snapshots cabinet.
try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      CABINET_SNAPSHOTS_KIND,
      CABINET_SNAPSHOTS_VISIBLE_LIMIT,
      cabinetSnapshotsPath,
      cabinetSnapshotsDecode,
      cabinetSnapshotsDataFor,
      cabinetSnapshotsFindVersion,
      cabinetSnapshotsDateLabel,
      cabinetSnapshotsAgeLabel,
      cabinetSnapshotsWordCount,
      cabinetSnapshotsDelta,
      cabinetSnapshotsSummary,
      cabinetSnapshotsReferencePath,
      cabinetSnapshotsReferenceInfo,
      cabinetSnapshotsChip,
      cabinetSnapshotsApplies,
      cabinetSnapshotsPaintKey,
      cabinetSnapshotsBuildBody,
      cabinetSnapshotsRender,
      cabinetSnapshotsOpenVersion,
      cabinetSnapshotsPreviousVersion,
      cabinetSnapshotsDiffUnavailable,
      cabinetSnapshotsDiffEmptyMessage,
      cabinetSnapshotsLiveBuffer,
      cabinetSnapshotsDecodeDiff,
      cabinetSnapshotsRenderDiff,
      CABINET_SNAPSHOTS_DIFF_VIEWS,
      ProseSnapshotVersionModal,
      cabinetSnapshotsReferenceChanged,
      cabinetSnapshotsResetForTests,
      BobLedgerToolsCabinetSnapshotsMixin,
    });
  }
} catch (_) {}
