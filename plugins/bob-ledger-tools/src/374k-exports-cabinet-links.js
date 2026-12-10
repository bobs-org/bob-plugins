// Test-facing exports for the derived Links cabinet (bob-cli-wc.3).
try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      CABINET_LINKS_KIND,
      CABINET_LINKS_ELIGIBLE_SPECIES,
      cabinetLinksProjectionFor,
      cabinetLinksSummaryFor,
      cabinetLinksAttentionFor,
      cabinetLinksProblemsFor,
      cabinetLinksAppliesFor,
      cabinetLinksPaintKeyFor,
      cabinetLinksNewestVisiblePosition,
      cabinetLinksFirstVisiblePosition,
      cabinetLinksFormatDate,
      cabinetLinksSanitizeId,
      cabinetLinksAlbumTitle,
      cabinetLinksGroupChipVisible,
      cabinetLinksRevealMention,
      cabinetLinksBuildBody,
      cabinetLinksBuildRow,
      cabinetLinksBuildBroken,
      cabinetLinksReadSource,
      cabinetLinksRevealFor,
      cabinetLinksSetReveal,
      cabinetLinksEnsureSubscription,
      cabinetLinksReleaseSubscription,
      cabinetLinksReleaseAllForPlugin,
      cabinetLinksSyncRecordSubscriptions,
      cabinetLinksHandleBuilt,
      cabinetLinksScheduleMountedReconcile,
      cabinetLinksClearMountDigests,
      cabinetLinksResetForTests,
      cabinetLinksRegisterProvider,
      cabinetLinksTeardownPlugin,
      BobLedgerToolsCabinetLinksMixin,
    });
  }
} catch (_) {}
