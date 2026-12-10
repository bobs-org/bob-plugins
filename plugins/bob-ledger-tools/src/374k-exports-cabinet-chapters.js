// Test-facing exports for the Ref Card Chapters cabinet.
try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      CABINET_CHAPTERS_KIND,
      CABINET_CHAPTERS_EMPTY,
      PROPERTY_CARD_CABINET_CHAPTERS_EMPTY,
      PROPERTY_CARD_CABINET_CHAPTERS_TALLY,
      propertyCardCatalogChaptersRowManaged,
      cabinetChaptersPath,
      cabinetChaptersRingState,
      cabinetChaptersStateLabel,
      cabinetChaptersParseWiki,
      cabinetChaptersParseRegion,
      cabinetChaptersBookFor,
      cabinetChaptersJoin,
      cabinetChaptersFormatLength,
      cabinetChaptersRemainingLength,
      cabinetChaptersHeader,
      cabinetChaptersSpineGeometry,
      cabinetChaptersPaintDigest,
      cabinetChaptersAppliesFor,
      cabinetChaptersPaintKeyFor,
      cabinetChaptersEnsureSubscription,
      cabinetChaptersReleaseSubscription,
      cabinetChaptersReleaseAllForPlugin,
      cabinetChaptersBuildBody,
      cabinetChaptersBuildSpine,
      cabinetChaptersBuildRow,
      cabinetChaptersResetForTests,
      cabinetChaptersRegisterProvider,
      cabinetChaptersTeardownPlugin,
      BobLedgerToolsCabinetChaptersMixin,
    });
  }
} catch (_) {}
