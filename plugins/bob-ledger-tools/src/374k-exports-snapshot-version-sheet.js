// Public and test-facing exports for the note version sheet, its sheet reads,
// inert kept-text rendering, and the Ref Card "Printed from" strip.
try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      SNAPSHOT_SERVICE_DIFF_CAPABILITY,
      snapshotServiceShowArgs,
      snapshotServiceDiffArgs,
      snapshotServiceDecodeShow,
      snapshotServiceDecodeDiff,
      BobLedgerToolsSnapshotReadsMixin,
      snapshotInertRender,
      snapshotInertSplitFrontmatter,
      snapshotInertAppendInline,
      SNAPSHOT_INERT_DOCUMENT,
      snapshotInertDocument,
      snapshotInertMarkDecisions,
      cabinetSnapshotsDecodeSections,
      snapshotVersionDecodeDiff,
      snapshotVersionRenderChanges,
      snapshotVersionRenderContents,
      snapshotVersionTargetIsTrack,
      snapshotVersionFirstView,
      snapshotVersionNotePath,
      snapshotVersionSheetAvailable,
      NoteSnapshotVersionModal,
      snapshotVersionOpen,
      cabinetSnapshotsSubjectOpensSheet,
      refNoteCardPrintedFromModel,
      refNoteCardPrintedFromStanding,
      refNoteCardPrintedFromData,
      refNoteCardPrintedFromDigest,
      refNoteCardPrintedFromText,
      refNoteCardPrintedFromEl,
      BobLedgerToolsRefNoteCardPrintedFromMixin,
    });
  }
} catch (_) {}
