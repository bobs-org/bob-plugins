// Test-facing exports for the read-only same-album Record Link index.
try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      recordLinkIndexCreate,
      recordLinkIndexForPlugin,
      recordLinkIndexRead,
      recordLinkIndexSubscribe,
      recordLinkIndexReleasePlugin,
      recordLinkIndexResetForTests,
      recordLinkIndexPinnedSnapshotForTests,
      recordLinkIndexSnippet,
      recordLinkIndexCollectMentions,
      recordLinkIndexHiddenRanges,
      recordLinkIndexWalkLines,
      recordLinkIndexParentIndex,
      recordLinkIndexStampDate,
      recordLinkIndexStripStampLead,
      recordLinkIndexMentionStamp,
      recordLinkIndexHiddenLineSet,
    });
  }
} catch (_) {}
